import { randomUUID } from 'node:crypto';
import { prisma } from '../../database/prisma.js';
import { Errors, AppError } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { redis } from '../../lib/redis.js';
import { logger, maskEmail } from '../../lib/logger.js';
import { audit, auditAsync } from '../audit/audit.service.js';
import type { Actor } from '../../common/http/types.js';
import { getDummyHash, verifyPassword } from './password.js';
import { refreshTokenTtlMs, signAccessToken } from './tokens.js';
import { permissionsOf } from '../../common/auth/permissions.js';
import type { AdminRole } from '../../generated/prisma/enums.js';

/** Brute-force protection: per-account and per-IP failure counters in Redis. */
export const LOCKOUT = {
  maxFailuresPerAccount: 5,
  maxFailuresPerIp: 20,
  windowSeconds: 15 * 60,
} as const;

export interface ClientContext {
  ip?: string;
  userAgent?: string;
}

export interface SessionTokens {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

export interface PublicAdmin {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  permissions: string[];
  lastLoginAt: Date | null;
}

const accountKey = (email: string) => `auth:fail:acct:${sha256(email)}`;
const ipKey = (ip: string) => `auth:fail:ip:${ip}`;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function assertNotLocked(email: string, ip?: string): Promise<void> {
  try {
    const r = redis();
    const [acct, byIp] = await Promise.all([r.get(accountKey(email)), ip ? r.get(ipKey(ip)) : Promise.resolve(null)]);
    const locked =
      Number(acct ?? 0) >= LOCKOUT.maxFailuresPerAccount || Number(byIp ?? 0) >= LOCKOUT.maxFailuresPerIp;
    if (locked) {
      const ttl = await r.ttl(Number(acct ?? 0) >= LOCKOUT.maxFailuresPerAccount ? accountKey(email) : ipKey(ip!));
      throw new AppError(
        429,
        'TOO_MANY_LOGIN_ATTEMPTS',
        'Too many failed login attempts. Try again later.',
        undefined,
        { 'Retry-After': String(Math.max(ttl, 1)) },
      );
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    // Redis outage: fail open (Argon2 cost + HTTP rate limiting still apply).
    logger.warn({ err: { message: (err as Error).message } }, 'Login lockout check unavailable');
  }
}

async function registerFailure(email: string, ip?: string): Promise<void> {
  try {
    const multi = redis().multi();
    multi.incr(accountKey(email)).expire(accountKey(email), LOCKOUT.windowSeconds, 'NX');
    if (ip) multi.incr(ipKey(ip)).expire(ipKey(ip), LOCKOUT.windowSeconds, 'NX');
    await multi.exec();
  } catch (err) {
    logger.warn({ err: { message: (err as Error).message } }, 'Could not record login failure');
  }
}

async function clearFailures(email: string): Promise<void> {
  await redis().del(accountKey(email)).catch(() => undefined);
}

async function issueRefreshToken(adminId: string, familyId: string, ctx: ClientContext) {
  const raw = randomToken(48);
  const expiresAt = new Date(Date.now() + refreshTokenTtlMs());
  const row = await prisma.refreshToken.create({
    data: {
      adminId,
      familyId,
      tokenHash: sha256(raw),
      expiresAt,
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent?.slice(0, 300) ?? null,
    },
  });
  return { raw, row };
}

export function toPublicAdmin(admin: {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  lastLoginAt: Date | null;
}): PublicAdmin {
  return {
    id: admin.id,
    email: admin.email,
    name: admin.name,
    role: admin.role,
    permissions: permissionsOf(admin.role),
    lastLoginAt: admin.lastLoginAt,
  };
}

export async function login(
  emailInput: string,
  password: string,
  ctx: ClientContext,
): Promise<{ admin: PublicAdmin; tokens: SessionTokens }> {
  const email = normalizeEmail(emailInput);
  await assertNotLocked(email, ctx.ip);

  const admin = await prisma.admin.findUnique({ where: { email } });
  // Always run Argon2 so response time does not reveal whether the account exists.
  const valid = await verifyPassword(admin?.passwordHash ?? (await getDummyHash()), password);

  if (!admin || !valid) {
    await registerFailure(email, ctx.ip);
    logger.warn({ email: maskEmail(email), ip: ctx.ip }, 'Failed admin login');
    if (admin) {
      auditAsync(
        { type: 'ADMIN', adminId: admin.id, label: admin.email, ip: ctx.ip },
        { action: 'auth.login_failed', entityType: 'admin', entityId: admin.id },
      );
    }
    throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }
  if (!admin.isActive) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
  }

  await clearFailures(email);
  const updated = await prisma.admin.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });
  const access = signAccessToken(admin.id, admin.role);
  const refresh = await issueRefreshToken(admin.id, randomUUID(), ctx);

  await audit(
    { type: 'ADMIN', adminId: admin.id, label: admin.email, ip: ctx.ip },
    { action: 'auth.login', entityType: 'admin', entityId: admin.id },
  );

  return {
    admin: toPublicAdmin(updated),
    tokens: {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: refresh.raw,
      refreshTokenExpiresAt: refresh.row.expiresAt,
    },
  };
}

/**
 * Rotates a refresh token. Every refresh token can be used exactly once; presenting a
 * token that was already rotated means it was stolen (or replayed), so the whole
 * session family is revoked.
 */
export async function refresh(
  rawToken: string,
  ctx: ClientContext,
): Promise<{ admin: PublicAdmin; tokens: SessionTokens }> {
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { admin: true },
  });
  if (!existing) throw Errors.unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');

  if (existing.revokedAt) {
    await revokeFamily(existing.familyId);
    await audit(
      { type: 'ADMIN', adminId: existing.adminId, label: existing.admin.email, ip: ctx.ip },
      { action: 'auth.refresh_token_reuse_detected', entityType: 'admin', entityId: existing.adminId },
    );
    logger.warn({ adminId: existing.adminId, ip: ctx.ip }, 'Refresh token reuse detected; session revoked');
    throw Errors.unauthorized('Session has been revoked', 'REFRESH_TOKEN_REUSED');
  }
  if (existing.expiresAt.getTime() <= Date.now()) {
    throw Errors.unauthorized('Session expired', 'REFRESH_TOKEN_EXPIRED');
  }
  if (!existing.admin.isActive) {
    await revokeFamily(existing.familyId);
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
  }

  const raw = randomToken(48);
  const expiresAt = new Date(Date.now() + refreshTokenTtlMs());

  const next = await prisma.$transaction(async (tx) => {
    // Conditional update guarantees only one concurrent request can rotate this token.
    const claimed = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count !== 1) return null;
    const created = await tx.refreshToken.create({
      data: {
        adminId: existing.adminId,
        familyId: existing.familyId,
        tokenHash: sha256(raw),
        expiresAt,
        ip: ctx.ip ?? null,
        userAgent: ctx.userAgent?.slice(0, 300) ?? null,
      },
    });
    await tx.refreshToken.update({ where: { id: existing.id }, data: { replacedById: created.id } });
    return created;
  });

  if (!next) {
    await revokeFamily(existing.familyId);
    throw Errors.unauthorized('Session has been revoked', 'REFRESH_TOKEN_REUSED');
  }

  const access = signAccessToken(existing.adminId, existing.admin.role);
  return {
    admin: toPublicAdmin(existing.admin),
    tokens: {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: raw,
      refreshTokenExpiresAt: next.expiresAt,
    },
  };
}

export async function logout(rawToken: string | undefined, actor?: Actor): Promise<void> {
  if (!rawToken) return;
  const existing = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(rawToken) } });
  if (!existing) return;
  await revokeFamily(existing.familyId);
  await audit(
    actor ?? { type: 'ADMIN', adminId: existing.adminId, label: existing.adminId },
    { action: 'auth.logout', entityType: 'admin', entityId: existing.adminId },
  );
}

export async function revokeFamily(familyId: string): Promise<void> {
  await prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllForAdmin(adminId: string): Promise<void> {
  await prisma.refreshToken.updateMany({ where: { adminId, revokedAt: null }, data: { revokedAt: new Date() } });
}
