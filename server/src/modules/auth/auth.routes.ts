import { Router, type CookieOptions, type Request, type Response } from 'express';
import { env, durationToMs } from '../../config/env.js';
import { ok, parse } from '../../common/http/respond.js';
import { requireAuth } from '../../common/middleware/auth.js';
import { requireCsrfHeader, CSRF_HEADER } from '../../common/middleware/csrf.js';
import { rateLimits } from '../../common/middleware/rate-limit.js';

import { prisma } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import { doc } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import * as auth from './auth.service.js';
import { AdminProfile, LoginBody, SessionResponse } from './auth.schemas.js';

export const REFRESH_COOKIE = 'ps_refresh';
const COOKIE_PATH = '/api/v1/auth';

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAMESITE,
    domain: env.COOKIE_DOMAIN,
    path: COOKIE_PATH,
    maxAge: durationToMs(env.JWT_REFRESH_EXPIRES_IN),
  };
}

function clientContext(req: Request): auth.ClientContext {
  return { ip: req.ip, userAgent: req.get('user-agent') ?? undefined };
}

function sendSession(res: Response, result: Awaited<ReturnType<typeof auth.login>>): void {
  res.cookie(REFRESH_COOKIE, result.tokens.refreshToken, cookieOptions());
  res.set('Cache-Control', 'no-store');
  ok(res, {
    admin: result.admin,
    accessToken: result.tokens.accessToken,
    accessTokenExpiresAt: result.tokens.accessTokenExpiresAt,
  });
}

const csrfHeaders = z.object({
  [CSRF_HEADER]: z.string().openapi({ example: 'XMLHttpRequest', description: 'Any non-empty value (CSRF protection).' }),
});

doc({
  method: 'post', path: '/api/v1/auth/login', tag: 'Auth', auth: 'public',
  summary: 'Admin login',
  description: 'Verifies credentials (Argon2id). Returns an access token and sets the HttpOnly refresh cookie. '
    + 'After 5 failed attempts per account (or 20 per IP) within 15 minutes login is locked for the rest of the window.',
  body: LoginBody, response: SessionResponse, errors: [401, 403],
});
doc({
  method: 'post', path: '/api/v1/auth/refresh', tag: 'Auth', auth: 'cookie', headers: csrfHeaders,
  summary: 'Rotate refresh token',
  description: 'Uses the refresh cookie (one-time use) and returns a new access token plus a new cookie. '
    + 'Reusing an already-rotated token revokes the whole session. Send requests sequentially (not in parallel).',
  response: SessionResponse,
});
doc({
  method: 'post', path: '/api/v1/auth/logout', tag: 'Auth', auth: 'cookie', headers: csrfHeaders,
  summary: 'Logout', description: 'Revokes the current session (refresh token family) and clears the cookie.',
  status: 204,
});
doc({ method: 'get', path: '/api/v1/auth/me', tag: 'Auth', auth: 'bearer', summary: 'Current admin profile', response: AdminProfile });

export function authRouter(): Router {
  const router = Router();

  router.post('/login', rateLimits.login(), async (req, res) => {
    const body = parse(LoginBody, req.body);
    sendSession(res, await auth.login(body.email, body.password, clientContext(req)));
  });

  router.post('/refresh', rateLimits.refresh(), requireCsrfHeader, async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      throw Errors.unauthorized('No refresh token', 'INVALID_REFRESH_TOKEN');
    }
    try {
      sendSession(res, await auth.refresh(token, clientContext(req)));
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, { ...cookieOptions(), maxAge: undefined });
      throw err;
    }
  });

  router.post('/logout', requireCsrfHeader, async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE];
    await auth.logout(typeof token === 'string' ? token : undefined);
    res.clearCookie(REFRESH_COOKIE, { ...cookieOptions(), maxAge: undefined });
    res.status(204).end();
  });

  router.get('/me', requireAuth, async (req, res) => {
    const admin = await prisma.admin.findUniqueOrThrow({ where: { id: req.admin!.id } });
    ok(res, auth.toPublicAdmin(admin));
  });

  return router;
}

