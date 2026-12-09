import { getAddress, isAddress, verifyMessage, type Hex } from 'viem';
import { generateSiweNonce, parseSiweMessage } from 'viem/siwe';
import { miniAppUrl, siweDomain } from '../../config/env.js';
import { AppError, Errors } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';
import { getSettings } from '../settings/settings.service.js';
import { enabledChainIds, isChainEnabled, publicClientFor } from './networks.js';
import { linkVerifiedWallet } from './wallets.service.js';

/**
 * Wallet ownership proof with Sign-In with Ethereum (EIP-4361).
 *
 *  1. POST /web3/auth/nonce  → single-use nonce bound to the Telegram user (Redis, 10 min).
 *  2. The Mini App builds the SIWE message and the wallet signs it (no transaction, no gas).
 *  3. POST /web3/auth/verify → the server checks domain, URI, version, chain, nonce
 *     (consumed atomically — no replay), issued-at/expiration window, statement and the
 *     signature itself, then links the address to the client profile.
 *
 * Private keys and seed phrases are never requested or handled.
 */

const NONCE_TTL_SECONDS = 10 * 60;
const MAX_MESSAGE_AGE_MS = 10 * 60_000;
const MAX_VALIDITY_MS = 15 * 60_000;
const CLOCK_SKEW_MS = 60_000;

interface NonceRecord {
  telegramUserId: string;
  statement: string;
  issuedAt: string;
}

const nonceKey = (nonce: string) => `siwe:nonce:${nonce}`;

function requireConfigured(): { domain: string; origin: string } {
  if (!siweDomain || !miniAppUrl) {
    throw Errors.unavailable('WEB3_NOT_CONFIGURED', 'Wallet linking is not configured on the server (MINIAPP_URL)');
  }
  return { domain: siweDomain, origin: new URL(miniAppUrl).origin };
}

export async function createNonce(telegramUserId: bigint) {
  const { domain, origin } = requireConfigured();
  const brand = (await getSettings()).business.companyName;
  const nonce = generateSiweNonce();
  const issuedAt = new Date();
  const statement = `Link this wallet to your ${brand} account (Telegram ID ${telegramUserId}). `
    + 'This does not send a transaction and costs no gas.';
  const record: NonceRecord = { telegramUserId: telegramUserId.toString(), statement, issuedAt: issuedAt.toISOString() };
  await redis().set(nonceKey(nonce), JSON.stringify(record), 'EX', NONCE_TTL_SECONDS);
  return {
    nonce,
    domain,
    uri: origin,
    version: '1' as const,
    statement,
    chainIds: enabledChainIds(),
    issuedAt,
    expiresAt: new Date(issuedAt.getTime() + NONCE_TTL_SECONDS * 1000),
    maxValiditySeconds: MAX_VALIDITY_MS / 1000,
  };
}

function invalid(message: string): AppError {
  return new AppError(401, 'SIWE_INVALID', message);
}

/** Verifies the signed SIWE message and links the wallet. Throws 401 SIWE_INVALID on any mismatch. */
export async function verifyAndLink(input: { telegramUserId: bigint; clientId: string; message: string; signature: string }) {
  const { domain, origin } = requireConfigured();
  const now = Date.now();

  let parsed: ReturnType<typeof parseSiweMessage>;
  try {
    parsed = parseSiweMessage(input.message);
  } catch {
    throw invalid('Malformed SIWE message');
  }
  if (!parsed.nonce) throw invalid('SIWE message has no nonce');

  // Consume the nonce first (atomically): every nonce is usable exactly once.
  const raw = await redis().getdel(nonceKey(parsed.nonce));
  if (!raw) throw invalid('Nonce is unknown, expired or already used');
  const record = JSON.parse(raw) as NonceRecord;
  if (record.telegramUserId !== input.telegramUserId.toString()) throw invalid('Nonce was issued to another user');

  if (parsed.domain !== domain) throw invalid('Domain mismatch');
  if (!parsed.uri || safeOrigin(parsed.uri) !== origin) throw invalid('URI mismatch');
  if (parsed.version !== '1') throw invalid('Unsupported SIWE version');
  if (!parsed.chainId || !isChainEnabled(parsed.chainId)) throw invalid('Unsupported network');
  if (parsed.statement !== record.statement) throw invalid('Statement mismatch');
  if (!parsed.address || !isAddress(parsed.address, { strict: false })) throw invalid('Invalid address');

  const issuedAt = parsed.issuedAt?.getTime();
  if (!issuedAt || issuedAt > now + CLOCK_SKEW_MS || issuedAt < now - MAX_MESSAGE_AGE_MS) throw invalid('issuedAt is outside the allowed window');
  if (issuedAt < new Date(record.issuedAt).getTime() - CLOCK_SKEW_MS) throw invalid('issuedAt predates the nonce');
  const expiresAt = parsed.expirationTime?.getTime();
  if (!expiresAt) throw invalid('expirationTime is required');
  if (expiresAt <= now) throw invalid('SIWE message has expired');
  if (expiresAt - issuedAt > MAX_VALIDITY_MS) throw invalid('expirationTime is too far in the future');
  if (parsed.notBefore && parsed.notBefore.getTime() > now + CLOCK_SKEW_MS) throw invalid('Message is not valid yet (notBefore)');

  if (!/^0x[0-9a-fA-F]+$/.test(input.signature) || input.signature.length > 20_000) throw invalid('Malformed signature');
  const address = getAddress(parsed.address);
  const signature = input.signature as Hex;

  // EOA wallets: local ecrecover. Smart-contract wallets (ERC-1271 / ERC-6492): RPC check when configured.
  let valid = await verifyMessage({ address, message: input.message, signature }).catch(() => false);
  if (!valid) {
    const client = publicClientFor(parsed.chainId);
    if (client) {
      valid = await client.verifyMessage({ address, message: input.message, signature }).catch((err: Error) => {
        logger.warn({ err: { message: err.message }, chainId: parsed.chainId }, 'Smart-wallet signature check failed');
        return false;
      });
    }
  }
  if (!valid) throw invalid('Signature does not match the address');

  return linkVerifiedWallet(input.clientId, address, parsed.chainId, {
    type: 'CLIENT',
    label: `telegram-client:${input.telegramUserId}`,
  });
}

function safeOrigin(uri: string): string | null {
  try {
    return new URL(uri).origin;
  } catch {
    return null;
  }
}
