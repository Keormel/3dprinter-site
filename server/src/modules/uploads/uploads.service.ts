import { randomUUID } from 'node:crypto';
import { prisma, type Db } from '../../database/prisma.js';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { getSettings } from '../settings/settings.service.js';
import { getStorage } from './storage.js';
import { detectFileType, SNIFF_BYTES } from './file-signature.js';
import type { UploadedFile } from '../../generated/prisma/client.js';
import type { Actor } from '../../common/http/types.js';
import { auditAsync } from '../audit/audit.service.js';

/**
 * Upload flow (files go straight from the browser to object storage):
 *   1. POST /uploads/presign  → server validates name/size, creates a PENDING record with a
 *                               server-generated storage key, returns a signed PUT URL + uploadToken.
 *   2. Browser PUTs the file to the signed URL.
 *   3. POST /uploads/confirm  → server checks the object exists, its size, and sniffs content.
 *   4. POST /orders           → references { uploadId, uploadToken } to attach the files.
 * The uploadToken (returned once, stored hashed) proves the caller owns the upload.
 *
 * Files sent to the Telegram bot are downloaded by the server, verified the same way and
 * stored under a server-generated key; they are owned by the sender's Telegram user id.
 */

export type FileReference =
  | { uploadId: string; uploadToken: string }
  | { uploadId: string; telegramUserId: bigint };

const MAX_NAME_LENGTH = 200;

export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = cleaned.length > 0 ? cleaned : 'file';
  if (safe.length <= MAX_NAME_LENGTH) return safe;
  const dot = safe.lastIndexOf('.');
  const ext = dot > 0 ? safe.slice(dot) : '';
  return safe.slice(0, MAX_NAME_LENGTH - ext.length) + ext;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function toPublicUpload(f: UploadedFile) {
  return {
    id: f.id,
    originalName: f.originalName,
    extension: f.extension,
    mimeType: f.mimeType,
    fileSize: f.fileSize,
    status: f.status,
    uploadedAt: f.uploadedAt,
  };
}

function newStorageKey(extension: string): string {
  const now = new Date();
  return `uploads/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${extension}`;
}

/** Validates name and size against the order settings. Returns the sanitized name and extension. */
export async function validateUploadMeta(fileName: string, fileSize: number, maxBytesOverride?: number) {
  const settings = await getSettings();
  if (!settings.orders.acceptingOrders) {
    throw Errors.unavailable('ORDERS_PAUSED', 'We are not accepting new orders at the moment');
  }
  const originalName = sanitizeFileName(fileName);
  const extension = extensionOf(originalName);
  const allowed: readonly string[] = settings.orders.allowedExtensions;
  if (!allowed.includes(extension)) {
    throw Errors.unprocessable('UNSUPPORTED_FILE_TYPE', `Unsupported file type ".${extension || '?'}". Allowed: ${allowed.join(', ')}`);
  }
  const maxBytes = Math.min(settings.orders.maxFileSizeMb * 1024 * 1024, maxBytesOverride ?? Infinity);
  if (fileSize > maxBytes) {
    throw Errors.unprocessable('FILE_TOO_LARGE', `File exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB limit`);
  }
  if (fileSize <= 0) throw Errors.unprocessable('INVALID_FILE', 'File is empty');
  return { originalName, extension, maxBytes };
}

/**
 * Stores a file the server already holds in memory (e.g. received by the Telegram bot):
 * content is verified by signature before anything is written to storage.
 */
export async function storeVerifiedFile(input: { fileName: string; content: Buffer; telegramUserId: bigint; maxBytes?: number }) {
  const { originalName, extension } = await validateUploadMeta(input.fileName, input.content.length, input.maxBytes);
  const detected = detectFileType(extension, input.content.subarray(0, SNIFF_BYTES), input.content.length);
  if (!detected) throw Errors.unprocessable('INVALID_FILE', `File content is not a valid .${extension} model`);

  const storageKey = newStorageKey(extension);
  await getStorage().put(storageKey, input.content);
  const file = await prisma.uploadedFile.create({
    data: {
      originalName,
      storageKey,
      extension,
      fileSize: input.content.length,
      mimeType: detected.mime,
      status: 'UPLOADED',
      uploadedAt: new Date(),
      // No upload token is issued: ownership is the Telegram user id.
      uploadTokenHash: sha256(randomToken(32)),
      telegramUserId: input.telegramUserId,
    },
  });
  return toPublicUpload(file);
}

export async function presignUpload(input: { fileName: string; fileSize: number }, ip?: string) {
  const { originalName, extension, maxBytes } = await validateUploadMeta(input.fileName, input.fileSize);

  const storage = getStorage();
  const storageKey = newStorageKey(extension);
  const uploadToken = randomToken(32);

  const file = await prisma.uploadedFile.create({
    data: {
      originalName,
      storageKey,
      extension,
      fileSize: input.fileSize,
      mimeType: 'application/octet-stream',
      uploadTokenHash: sha256(uploadToken),
      uploaderIp: ip ?? null,
    },
  });

  const ttl = env.UPLOAD_URL_TTL_SECONDS;
  const signed = await storage.presignPut(storageKey, input.fileSize, ttl);

  return {
    uploadId: file.id,
    uploadToken,
    uploadUrl: signed.url,
    method: 'PUT' as const,
    headers: signed.headers,
    expiresAt: new Date(Date.now() + ttl * 1000),
    maxFileSize: maxBytes,
  };
}

async function loadOwnedUpload(ref: FileReference, db: Db = prisma): Promise<UploadedFile> {
  const file = await db.uploadedFile.findUnique({ where: { id: ref.uploadId } });
  const owned = file && ('uploadToken' in ref
    ? !file.telegramUserId && safeEqual(file.uploadTokenHash, sha256(ref.uploadToken))
    : file.telegramUserId === ref.telegramUserId);
  // Same error for "missing" and "not yours" so ids cannot be probed.
  if (!file || !owned) throw Errors.notFound('UPLOAD_NOT_FOUND', 'Upload not found');
  return file;
}

async function reject(file: UploadedFile, reason: string): Promise<never> {
  await getStorage()
    .delete(file.storageKey)
    .catch((err) => logger.warn({ err, uploadId: file.id }, 'Could not delete rejected upload'));
  await prisma.uploadedFile.update({ where: { id: file.id }, data: { status: 'REJECTED', rejectionReason: reason } });
  throw Errors.unprocessable('INVALID_FILE', reason);
}

export async function confirmUpload(ref: { uploadId: string; uploadToken: string }) {
  const file = await loadOwnedUpload(ref);
  if (file.status === 'UPLOADED') return toPublicUpload(file);
  if (file.status === 'REJECTED') throw Errors.unprocessable('INVALID_FILE', file.rejectionReason ?? 'File was rejected');

  const storage = getStorage();
  const head = await storage.head(file.storageKey);
  if (!head) throw Errors.conflict('UPLOAD_INCOMPLETE', 'The file has not been uploaded to storage yet');

  if (head.size !== file.fileSize) {
    return reject(file, `Uploaded size (${head.size} bytes) does not match declared size (${file.fileSize} bytes)`);
  }
  if (head.size === 0) return reject(file, 'File is empty');

  const sample = await storage.readRange(file.storageKey, 0, Math.min(SNIFF_BYTES, head.size) - 1);
  const detected = detectFileType(file.extension, sample, head.size);
  if (!detected) {
    return reject(file, `File content is not a valid .${file.extension} model`);
  }

  const updated = await prisma.uploadedFile.update({
    where: { id: file.id },
    data: { status: 'UPLOADED', mimeType: detected.mime, uploadedAt: new Date() },
  });
  return toPublicUpload(updated);
}

/**
 * Attaches confirmed uploads to an order. Runs inside the order-creation transaction;
 * the conditional update prevents the same upload being attached to two orders.
 */
export async function attachUploads(tx: Db, orderId: string, refs: FileReference[]): Promise<UploadedFile[]> {
  const settings = await getSettings();
  if (refs.length > settings.orders.maxFilesPerOrder) {
    throw Errors.unprocessable('TOO_MANY_FILES', `At most ${settings.orders.maxFilesPerOrder} files per order`);
  }
  const ids = new Set(refs.map((r) => r.uploadId));
  if (ids.size !== refs.length) throw Errors.unprocessable('DUPLICATE_FILE', 'The same file was referenced twice');

  const files: UploadedFile[] = [];
  for (const ref of refs) {
    const file = await loadOwnedUpload(ref, tx);
    if (file.orderId) throw Errors.conflict('UPLOAD_ALREADY_ATTACHED', 'File is already attached to an order');
    if (file.status !== 'UPLOADED') {
      throw Errors.unprocessable('UPLOAD_NOT_CONFIRMED', `File "${file.originalName}" has not been confirmed`);
    }
    files.push(file);
  }

  const updated = await tx.uploadedFile.updateMany({
    where: { id: { in: [...ids] }, orderId: null, status: 'UPLOADED' },
    data: { orderId, attachedAt: new Date() },
  });
  if (updated.count !== files.length) {
    throw Errors.conflict('UPLOAD_ALREADY_ATTACHED', 'File is already attached to an order');
  }
  return files;
}

export async function createDownloadUrl(id: string, actor: Actor) {
  const file = await prisma.uploadedFile.findUnique({ where: { id } });
  if (!file || file.status !== 'UPLOADED') throw Errors.notFound('UPLOAD_NOT_FOUND', 'File not found');
  const ttl = env.DOWNLOAD_URL_TTL_SECONDS;
  const url = await getStorage().presignGet(file.storageKey, file.originalName, ttl);
  auditAsync(actor, { action: 'upload.download', entityType: 'uploaded_file', entityId: file.id, metadata: { orderId: file.orderId } });
  return { url, expiresAt: new Date(Date.now() + ttl * 1000), file: toPublicUpload(file) };
}

/** Removes uploads that never became part of an order (abandoned, rejected). */
export async function cleanupStaleUploads(): Promise<{ deleted: number; failed: number }> {
  const settings = await getSettings();
  const cutoff = new Date(Date.now() - settings.orders.pendingUploadRetentionHours * 3_600_000);
  const stale = await prisma.uploadedFile.findMany({
    where: { orderId: null, createdAt: { lt: cutoff } },
    take: 500,
  });
  let deleted = 0;
  let failed = 0;
  for (const file of stale) {
    try {
      if (file.status !== 'REJECTED') await getStorage().delete(file.storageKey);
      await prisma.uploadedFile.deleteMany({ where: { id: file.id, orderId: null } });
      deleted++;
    } catch (err) {
      failed++;
      logger.warn({ err, uploadId: file.id }, 'Failed to clean up stale upload');
    }
  }
  return { deleted, failed };
}
