import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Validation of Telegram Mini App `initData`, as specified by Telegram
 * (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app):
 *
 *   secret_key = HMAC_SHA256(key = "WebAppData", message = <bot token>)
 *   hash       = hex(HMAC_SHA256(key = secret_key, message = data_check_string))
 *
 * data_check_string = all received fields except `hash`, sorted by key, as "key=value",
 * joined with "\n". The user id is trusted only after this check succeeds.
 */

export interface InitDataUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_bot?: boolean;
}

export interface VerifiedInitData {
  user: InitDataUser;
  authDate: Date;
  queryId?: string;
  startParam?: string;
}

export class InitDataError extends Error {}

function dataCheckString(params: URLSearchParams): string {
  return [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

export function signInitData(params: URLSearchParams, botToken: string): string {
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  return createHmac('sha256', secret).update(dataCheckString(params)).digest('hex');
}

export function verifyInitData(
  initData: string,
  botToken: string,
  options: { maxAgeSeconds: number; now?: Date },
): VerifiedInitData {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new InitDataError('initData has no valid hash');
  if (params.getAll('hash').length !== 1) throw new InitDataError('initData has duplicate hash fields');

  const expected = Buffer.from(signInitData(params, botToken), 'hex');
  const given = Buffer.from(hash, 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new InitDataError('initData signature is invalid');
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0) throw new InitDataError('initData has no auth_date');
  const now = (options.now ?? new Date()).getTime() / 1000;
  if (now - authDate > options.maxAgeSeconds) throw new InitDataError('initData has expired');
  if (authDate - now > 60) throw new InitDataError('initData auth_date is in the future');

  let user: InitDataUser;
  try {
    user = JSON.parse(params.get('user') ?? '') as InitDataUser;
  } catch {
    throw new InitDataError('initData has no user');
  }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || typeof user.first_name !== 'string') {
    throw new InitDataError('initData user is invalid');
  }
  if (user.is_bot) throw new InitDataError('Bots cannot use the Mini App');

  return {
    user,
    authDate: new Date(authDate * 1000),
    queryId: params.get('query_id') ?? undefined,
    startParam: params.get('start_param') ?? undefined,
  };
}
