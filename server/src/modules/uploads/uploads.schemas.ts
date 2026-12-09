import { z } from '../../openapi/zod.js';

export const PresignBody = z
  .strictObject({
    fileName: z.string().min(1).max(255).openapi({ example: 'model_3d.stl' }),
    fileSize: z.int().positive().max(2 ** 31 - 1).openapi({ example: 1048576, description: 'Exact size in bytes' }),
  })
  .openapi('PresignUploadRequest');

export const PresignResponse = z
  .object({
    uploadId: z.uuid(),
    uploadToken: z.string().openapi({ description: 'Secret proving ownership of this upload. Send it to /confirm and /orders.' }),
    uploadUrl: z.url(),
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()).openapi({ example: { 'Content-Type': 'application/octet-stream' } }),
    expiresAt: z.iso.datetime(),
    maxFileSize: z.number().int(),
  })
  .openapi('PresignUploadResponse');

export const FileRef = z
  .strictObject({ uploadId: z.uuid(), uploadToken: z.string().min(20).max(100) })
  .openapi('FileReference');

export const UploadInfo = z
  .object({
    id: z.uuid(),
    originalName: z.string(),
    extension: z.string(),
    mimeType: z.string().openapi({ description: 'Detected by the server from file content' }),
    fileSize: z.number().int(),
    status: z.enum(['PENDING', 'UPLOADED', 'REJECTED']),
    uploadedAt: z.iso.datetime().nullable(),
  })
  .openapi('UploadedFile');

export const DownloadResponse = z
  .object({ url: z.url(), expiresAt: z.iso.datetime(), file: UploadInfo })
  .openapi('DownloadUrl');
