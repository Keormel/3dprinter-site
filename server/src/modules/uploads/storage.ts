import {
  DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client, NotFound,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env, storageConfigured } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';

/**
 * Private S3-compatible object storage (Cloudflare R2, AWS S3, MinIO, RustFS …).
 * Objects are never public: uploads and downloads use short-lived pre-signed URLs.
 */
export interface ObjectStorage {
  presignPut(key: string, contentLength: number, ttlSeconds: number): Promise<{ url: string; headers: Record<string, string> }>;
  presignGet(key: string, downloadName: string, ttlSeconds: number): Promise<string>;
  /** Server-side upload (files received by the Telegram bot). */
  put(key: string, body: Buffer): Promise<void>;
  head(key: string): Promise<{ size: number } | null>;
  readRange(key: string, start: number, endInclusive: number): Promise<Buffer>;
  delete(key: string): Promise<void>;
  ping(): Promise<void>;
}

export const UPLOAD_CONTENT_TYPE = 'application/octet-stream';

class S3Storage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor() {
    this.bucket = env.S3_BUCKET!;
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: env.S3_ACCESS_KEY!, secretAccessKey: env.S3_SECRET_KEY! },
      // Browsers cannot compute SDK checksums for presigned PUTs; R2 also rejects them.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async presignPut(key: string, contentLength: number, ttlSeconds: number) {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: UPLOAD_CONTENT_TYPE,
      ContentLength: contentLength,
    });
    // Signing content-length makes storage reject bodies that differ from the declared size.
    const url = await getSignedUrl(this.client, command, {
      expiresIn: ttlSeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return { url, headers: { 'Content-Type': UPLOAD_CONTENT_TYPE } };
  }

  async put(key: string, body: Buffer) {
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: body, ContentType: UPLOAD_CONTENT_TYPE, ContentLength: body.length,
      }));
    } catch (err) {
      logger.error({ err, key }, 'Storage put failed');
      throw Errors.unavailable('STORAGE_UNAVAILABLE', 'File storage is temporarily unavailable');
    }
  }

  async presignGet(key: string, downloadName: string, ttlSeconds: number) {
    const ascii = downloadName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      ResponseContentType: UPLOAD_CONTENT_TYPE,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  async head(key: string) {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: Number(res.ContentLength ?? 0) };
    } catch (err) {
      if (err instanceof NotFound || (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) {
        return null;
      }
      logger.error({ err, key }, 'Storage HEAD failed');
      throw Errors.unavailable('STORAGE_UNAVAILABLE', 'File storage is temporarily unavailable');
    }
  }

  async readRange(key: string, start: number, endInclusive: number) {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=${start}-${endInclusive}` }),
      );
      const bytes = await res.Body!.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err) {
      logger.error({ err, key }, 'Storage range read failed');
      throw Errors.unavailable('STORAGE_UNAVAILABLE', 'File storage is temporarily unavailable');
    }
  }

  async delete(key: string) {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      logger.error({ err, key }, 'Storage delete failed');
      throw err;
    }
  }

  async ping() {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }
}

let instance: ObjectStorage | undefined;

export function getStorage(): ObjectStorage {
  if (!storageConfigured) {
    throw Errors.unavailable('STORAGE_NOT_CONFIGURED', 'File storage is not configured on the server');
  }
  instance ??= new S3Storage();
  return instance;
}

/** Test hook. */
export function setStorage(storage: ObjectStorage | undefined): void {
  instance = storage;
}
