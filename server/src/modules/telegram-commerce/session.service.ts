import { randomUUID } from 'node:crypto';
import { prisma, Prisma } from '../../database/prisma.js';
import { durationToMs, env } from '../../config/env.js';
import type { PrintQuality, TelegramFlowState } from '../../generated/prisma/enums.js';

/**
 * Ordering dialogue state (FSM) per Telegram user, stored in PostgreSQL (telegram_sessions).
 *
 * - Holds only the unconfirmed draft. A submitted order lives in `orders`; the draft keeps
 *   just the resulting order number.
 * - `revision` grows on every step. Flow buttons carry the revision they were rendered with,
 *   so a stale, repeated or replayed button press is rejected (optimistic locking).
 * - Drafts expire after TELEGRAM_SESSION_TTL of inactivity.
 */

export interface DraftData {
  /** Idempotency key for submitting this draft (one order per draft, even on double submit). */
  draftId?: string;
  /** Profile entry in progress. */
  profileName?: string;
  profileEmail?: string | null;
  file?: { uploadId: string; name: string; size: number };
  material?: { slug: string; name: string };
  color?: { code: string; name: string };
  quantity?: number;
  printQuality?: PrintQuality;
  infillPercentage?: number;
  postProcessing?: string[];
  comment?: string;
  /** Set when the draft was submitted. */
  orderNumber?: number;
  /** Step to go to after a single edit (instead of walking through the whole flow). */
  returnToReview?: boolean;
}

export interface Session {
  state: TelegramFlowState;
  data: DraftData;
  revision: number;
  /** The previous draft expired and was discarded while loading. */
  expired: boolean;
}

const IDLE_STATES: ReadonlySet<TelegramFlowState> = new Set(['IDLE', 'ORDER_COMPLETED']);

export function hasActiveDraft(session: Session): boolean {
  return !IDLE_STATES.has(session.state);
}

function ttlDate(): Date {
  return new Date(Date.now() + durationToMs(env.TELEGRAM_SESSION_TTL));
}

/** Loads (or creates) the session. An expired active draft is reset to IDLE. */
export async function loadSession(telegramUserId: bigint): Promise<Session> {
  const row = await prisma.telegramSession.upsert({
    where: { telegramUserId },
    create: { telegramUserId, expiresAt: ttlDate() },
    update: {},
  });
  const expired = row.expiresAt.getTime() < Date.now() && !IDLE_STATES.has(row.state);
  if (expired) {
    const reset = await prisma.telegramSession.update({
      where: { telegramUserId },
      data: { state: 'IDLE', temporaryData: {}, revision: { increment: 1 }, expiresAt: ttlDate() },
    });
    return { state: reset.state, data: {}, revision: reset.revision, expired: true };
  }
  return { state: row.state, data: (row.temporaryData ?? {}) as DraftData, revision: row.revision, expired: false };
}

/**
 * Moves the session to a new state. Succeeds only if the revision is still the one the
 * caller saw; returns the new session or null when another update won the race.
 */
export async function transition(
  telegramUserId: bigint,
  expectedRevision: number,
  state: TelegramFlowState,
  data: DraftData,
): Promise<Session | null> {
  const updated = await prisma.telegramSession.updateMany({
    where: { telegramUserId, revision: expectedRevision },
    data: {
      state,
      temporaryData: data as Prisma.InputJsonValue,
      revision: { increment: 1 },
      expiresAt: ttlDate(),
    },
  });
  if (updated.count !== 1) return null;
  return { state, data, revision: expectedRevision + 1, expired: false };
}

/** Starts a fresh draft (keeps nothing from the previous one). */
export function newDraft(): DraftData {
  return { draftId: randomUUID(), quantity: 1, printQuality: 'STANDARD', infillPercentage: 20, postProcessing: [] };
}

export async function resetSession(telegramUserId: bigint): Promise<void> {
  await prisma.telegramSession.updateMany({
    where: { telegramUserId },
    data: { state: 'IDLE', temporaryData: {}, revision: { increment: 1 }, expiresAt: ttlDate() },
  });
}

/** Maintenance: drops long-expired sessions (their unattached files are cleaned up separately). */
export async function deleteExpiredSessions(olderThanMs = 7 * 86_400_000): Promise<number> {
  const res = await prisma.telegramSession.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - olderThanMs) } } });
  return res.count;
}
