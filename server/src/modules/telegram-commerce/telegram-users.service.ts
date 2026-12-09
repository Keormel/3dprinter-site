import { prisma, isUniqueViolation } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import type { TelegramUser, Client } from '../../generated/prisma/client.js';

/**
 * One Telegram account ↔ one client profile. The profile is created on first contact
 * and belongs exclusively to that Telegram account (it is never merged with website
 * clients by e-mail, so typing someone else's e-mail cannot take over their profile).
 */

/** Identity fields as Telegram reports them (bot update `from` or verified initData `user`). */
export interface TelegramIdentity {
  id: number | bigint;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export type TelegramUserWithClient = TelegramUser & { client: Client };

const USERNAME_RE = /^[A-Za-z0-9_]{5,32}$/;

function displayName(identity: TelegramIdentity): string {
  const name = [identity.first_name, identity.last_name].filter(Boolean).join(' ').trim();
  return (name || 'Telegram user').slice(0, 120);
}

/** Finds or creates the Telegram user and their client profile; keeps username/name fresh. */
export async function ensureTelegramUser(identity: TelegramIdentity): Promise<TelegramUserWithClient> {
  const telegramUserId = BigInt(identity.id);
  const username = identity.username && USERNAME_RE.test(identity.username) ? identity.username : null;

  const existing = await prisma.telegramUser.findUnique({ where: { telegramUserId }, include: { client: true } });
  if (existing) {
    const changed = existing.username !== username || existing.firstName !== identity.first_name
      || (existing.lastName ?? null) !== (identity.last_name ?? null);
    if (!changed) return existing;
    return prisma.telegramUser.update({
      where: { telegramUserId },
      data: {
        username,
        firstName: identity.first_name,
        lastName: identity.last_name ?? null,
        languageCode: identity.language_code ?? existing.languageCode,
        client: { update: { telegramUsername: username } },
      },
      include: { client: true },
    });
  }

  try {
    return await prisma.telegramUser.create({
      data: {
        telegramUserId,
        username,
        firstName: identity.first_name,
        lastName: identity.last_name ?? null,
        languageCode: identity.language_code ?? null,
        client: { create: { name: displayName(identity), telegramUsername: username } },
      },
      include: { client: true },
    });
  } catch (err) {
    // Two first updates from the same user raced: the other one created the profile.
    if (isUniqueViolation(err)) {
      return prisma.telegramUser.findUniqueOrThrow({ where: { telegramUserId }, include: { client: true } });
    }
    throw err;
  }
}

export async function getTelegramUser(telegramUserId: bigint): Promise<TelegramUserWithClient | null> {
  return prisma.telegramUser.findUnique({ where: { telegramUserId }, include: { client: true } });
}

/** Updates the client's contact details (the profile belongs to this Telegram user only). */
export async function updateTelegramProfile(
  telegramUserId: bigint,
  data: { name?: string; email?: string | null; phone?: string | null; confirm?: boolean },
): Promise<TelegramUserWithClient> {
  const user = await prisma.telegramUser.findUnique({ where: { telegramUserId } });
  if (!user) throw Errors.notFound('TELEGRAM_USER_NOT_FOUND', 'Telegram user not found');
  try {
    return await prisma.telegramUser.update({
      where: { telegramUserId },
      data: {
        ...(data.confirm ? { profileConfirmedAt: new Date() } : {}),
        client: {
          update: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.email !== undefined ? { email: data.email } : {}),
            ...(data.phone !== undefined ? { phone: data.phone } : {}),
          },
        },
      },
      include: { client: true },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw Errors.conflict('EMAIL_IN_USE', 'This e-mail is already used by another customer profile');
    }
    throw err;
  }
}
