import { Router } from 'express';
import { ok, parse } from '../../common/http/respond.js';
import { rateLimits } from '../../common/middleware/rate-limit.js';
import { doc } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import { requireTelegramUser } from '../telegram-commerce/miniapp-auth.js';
import { listNetworks } from './networks.js';
import { createNonce, verifyAndLink } from './siwe.service.js';
import { getWalletForClient, unlinkWallet } from './wallets.service.js';

const NonceResponse = z
  .object({
    nonce: z.string(), domain: z.string(), uri: z.string(), version: z.literal('1'), statement: z.string(),
    chainIds: z.array(z.number().int()), issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
    maxValiditySeconds: z.number().int(),
  })
  .openapi('SiweNonce');

const VerifyBody = z
  .strictObject({
    message: z.string().min(50).max(4000).openapi({ description: 'EIP-4361 message built from the nonce response' }),
    signature: z.string().regex(/^0x[0-9a-fA-F]+$/).max(20_000).openapi({ description: 'personal_sign signature of the message' }),
  })
  .openapi('SiweVerifyRequest');

const WalletSchema = z
  .object({
    address: z.string().openapi({ example: '0x1234567890abcdef1234567890ABCDEF12345678' }),
    chainId: z.number().int().openapi({ example: 8453 }),
    isVerified: z.boolean(),
    verifiedAt: z.iso.datetime().nullable(),
    linkedAt: z.iso.datetime(),
  })
  .openapi('Wallet');

const NetworkSchema = z
  .object({
    chainId: z.number().int(), name: z.string(), testnet: z.boolean(), nativeCurrency: z.string(), explorerUrl: z.string().nullable(),
  })
  .openapi('Web3Network');

const tag = 'Web3 wallet';
doc({ method: 'get', path: '/api/v1/web3/networks', tag, auth: 'public', summary: 'Supported EVM networks', response: z.array(NetworkSchema) });
doc({
  method: 'post', path: '/api/v1/web3/auth/nonce', tag, auth: 'miniapp', summary: 'Get a SIWE nonce',
  description: 'Single-use nonce (10 minutes) bound to the authenticated Telegram user, plus the exact domain, URI and statement the SIWE message must contain.',
  response: NonceResponse, errors: [503],
});
doc({
  method: 'post', path: '/api/v1/web3/auth/verify', tag, auth: 'miniapp', summary: 'Verify a SIWE signature and link the wallet',
  description: 'Checks signature, nonce (single use), domain, URI, chain id, issued-at and expiration on the server. '
    + 'Replaces a previously linked wallet. One address can be linked to one account only (409).',
  body: VerifyBody, response: WalletSchema, errors: [409, 503],
});
doc({ method: 'get', path: '/api/v1/web3/wallet', tag, auth: 'miniapp', summary: 'My linked wallet', response: WalletSchema.nullable() });
doc({ method: 'delete', path: '/api/v1/web3/wallet', tag, auth: 'miniapp', summary: 'Disconnect my wallet', status: 204 });

export function web3Router(): Router {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/networks', (_req, res) => {
    ok(res, listNetworks());
  });

  router.post('/auth/nonce', requireTelegramUser, rateLimits.web3Auth(), async (req, res) => {
    ok(res, await createNonce(req.telegramUser!.telegramUserId));
  });

  router.post('/auth/verify', requireTelegramUser, rateLimits.web3Auth(), async (req, res) => {
    const body = parse(VerifyBody, req.body);
    const user = req.telegramUser!;
    ok(res, await verifyAndLink({ telegramUserId: user.telegramUserId, clientId: user.clientId, message: body.message, signature: body.signature }));
  });

  router.get('/wallet', requireTelegramUser, async (req, res) => {
    ok(res, await getWalletForClient(req.telegramUser!.clientId));
  });

  router.delete('/wallet', requireTelegramUser, async (req, res) => {
    await unlinkWallet(req.telegramUser!.clientId, { type: 'CLIENT', label: `telegram-client:${req.telegramUser!.telegramUserId}` });
    res.status(204).end();
  });

  return router;
}
