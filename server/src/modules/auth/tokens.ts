import jwt from 'jsonwebtoken';
import { env, durationToMs } from '../../config/env.js';
import type { AdminRole } from '../../generated/prisma/enums.js';
import { Errors } from '../../lib/errors.js';

const ISSUER = 'printshop-api';
const AUDIENCE = 'printshop-admin';

export interface AccessTokenClaims {
  sub: string;
  role: AdminRole;
  typ: 'access';
  exp: number;
  iat: number;
}

export function signAccessToken(adminId: string, role: AdminRole): { token: string; expiresAt: Date } {
  const ttlMs = durationToMs(env.JWT_ACCESS_EXPIRES_IN);
  const token = jwt.sign({ role, typ: 'access' }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: adminId,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: Math.floor(ttlMs / 1000),
  });
  return { token, expiresAt: new Date(Date.now() + ttlMs) };
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    }) as AccessTokenClaims;
    if (claims.typ !== 'access' || typeof claims.sub !== 'string') throw new Error('wrong token type');
    return claims;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw Errors.unauthorized('Access token expired', 'TOKEN_EXPIRED');
    throw Errors.unauthorized('Invalid access token', 'INVALID_TOKEN');
  }
}

export const refreshTokenTtlMs = (): number => durationToMs(env.JWT_REFRESH_EXPIRES_IN);
