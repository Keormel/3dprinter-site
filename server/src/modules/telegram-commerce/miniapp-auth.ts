import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import { env, durationToMs, telegramConfigured } from '../../config/env.js';
import { AppError, Errors } from '../../lib/errors.js';
import { verifyInitData, InitDataError } from './init-data.js';
import { ensureTelegramUser, getTelegramUser, type TelegramUserWithClient } from './telegram-users.service.js';

/**
 * Mini App sessions. POST /telegram/auth/verify checks Telegram's signed initData and
 * returns a short-lived bearer token bound to that Telegram user. The token has its own
 * audience, so it can never be used as an admin token (and vice versa).
 */
const ISSUER = 'printshop-api';
const AUDIENCE = 'printshop-miniapp';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      telegramUser?: TelegramUserWithClient;
    }
  }
}

export function signMiniAppToken(telegramUserId: bigint): { token: string; expiresAt: Date } {
  const ttlMs = durationToMs(env.MINIAPP_SESSION_TTL);
  const token = jwt.sign({ typ: 'miniapp' }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: telegramUserId.toString(),
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: Math.floor(ttlMs / 1000),
  });
  return { token, expiresAt: new Date(Date.now() + ttlMs) };
}

function verifyMiniAppToken(token: string): bigint {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE }) as {
      sub?: string; typ?: string;
    };
    if (claims.typ !== 'miniapp' || !claims.sub || !/^\d{1,20}$/.test(claims.sub)) throw new Error('wrong token type');
    return BigInt(claims.sub);
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw Errors.unauthorized('Session expired, reopen the Mini App', 'TOKEN_EXPIRED');
    throw Errors.unauthorized('Invalid session token', 'INVALID_TOKEN');
  }
}

export async function authenticateInitData(initData: string) {
  if (!telegramConfigured) throw Errors.unavailable('TELEGRAM_NOT_CONFIGURED', 'Telegram is not configured on the server');
  let verified;
  try {
    verified = verifyInitData(initData, env.TELEGRAM_BOT_TOKEN!, { maxAgeSeconds: env.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS });
  } catch (err) {
    if (err instanceof InitDataError) throw new AppError(401, 'INVALID_INIT_DATA', err.message);
    throw err;
  }
  const user = await ensureTelegramUser(verified.user);
  const session = signMiniAppToken(user.telegramUserId);
  return { ...session, user };
}

/** Requires a valid Mini App bearer token; loads the Telegram user and client profile. */
export const requireTelegramUser: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw Errors.unauthorized();
  const telegramUserId = verifyMiniAppToken(header.slice(7).trim());
  const user = await getTelegramUser(telegramUserId);
  if (!user) throw Errors.unauthorized('Unknown Telegram user', 'INVALID_TOKEN');
  req.telegramUser = user;
  next();
};
