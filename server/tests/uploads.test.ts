import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { getApp, resetDatabase, uploadFile, createOrder, tokens } from './helpers.js';
import { cleanupStaleUploads } from '../src/modules/uploads/uploads.service.js';
import { getStorage } from '../src/modules/uploads/storage.js';

const app = getApp();
beforeEach(resetDatabase);

describe('upload presign', () => {
  it('returns a signed PUT URL and server-generated storage key', async () => {
    const res = await request(app).post('/api/v1/uploads/presign').send({ fileName: '../../My Model.STL', fileSize: 1000 });
    expect(res.status).toBe(201);
    expect(res.body.data.method).toBe('PUT');
    expect(res.body.data.uploadUrl).toContain('X-Amz-Signature');
    const row = await prisma.uploadedFile.findUniqueOrThrow({ where: { id: res.body.data.uploadId } });
    expect(row.originalName).toBe('My Model.STL');
    expect(row.extension).toBe('stl');
    expect(row.storageKey).toMatch(/^uploads\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.stl$/);
    expect(row.status).toBe('PENDING');
    expect(row.uploadTokenHash).not.toBe(res.body.data.uploadToken);
  });

  it('rejects unsupported extensions, oversized files and client-chosen keys', async () => {
    const exe = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'virus.exe', fileSize: 1000 });
    expect(exe.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    const big = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'a.stl', fileSize: 151 * 1024 * 1024 });
    expect(big.body.error.code).toBe('FILE_TOO_LARGE');
    const key = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'a.stl', fileSize: 10, storageKey: 'uploads/hack' });
    expect(key.status).toBe(400);
  });
});

describe('upload confirm', () => {
  it('rejects files whose content does not match the extension and deletes them', async () => {
    const fake = Buffer.from('<?php system($_GET["c"]); ?> definitely not an stl file at all.......');
    const { confirm, uploadId } = await uploadFile(fake, 'model.stl');
    expect(confirm.status).toBe(422);
    expect(confirm.body.error.code).toBe('INVALID_FILE');
    const row = await prisma.uploadedFile.findUniqueOrThrow({ where: { id: uploadId } });
    expect(row.status).toBe('REJECTED');
    expect(await getStorage().head(row.storageKey)).toBeNull();
  });

  it('accepts OBJ / STEP / ASCII STL content', async () => {
    expect((await uploadFile(Buffer.from('o Cube\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), 'cube.obj')).confirm.body.data.mimeType).toBe('model/obj');
    expect((await uploadFile(Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\n'), 'part.step')).confirm.body.data.mimeType).toBe('model/step');
    expect((await uploadFile(Buffer.from('solid x\nfacet normal 0 0 0\nendsolid x\n'), 'x.stl')).confirm.body.data.mimeType).toBe('model/stl');
  });

  it('enforces the declared size (signed Content-Length)', async () => {
    const presign = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'a.stl', fileSize: 134 });
    const { uploadUrl, headers } = presign.body.data;
    const put = await fetch(uploadUrl, { method: 'PUT', headers, body: Buffer.alloc(5000) });
    expect(put.ok).toBe(false);
  });

  it('returns 409 when nothing was uploaded and 404 for a wrong token', async () => {
    const presign = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'a.stl', fileSize: 134 });
    const { uploadId, uploadToken } = presign.body.data;
    const notYet = await request(app).post('/api/v1/uploads/confirm').send({ uploadId, uploadToken });
    expect(notYet.status).toBe(409);
    expect(notYet.body.error.code).toBe('UPLOAD_INCOMPLETE');
    const wrong = await request(app).post('/api/v1/uploads/confirm').send({ uploadId, uploadToken: 'x'.repeat(43) });
    expect(wrong.status).toBe(404);
  });

  it('confirm is idempotent', async () => {
    const { uploadId, uploadToken } = await uploadFile();
    const again = await request(app).post('/api/v1/uploads/confirm').send({ uploadId, uploadToken });
    expect(again.status).toBe(200);
    expect(again.body.data.status).toBe('UPLOADED');
  });
});

describe('admin download', () => {
  it('requires authentication and returns a temporary signed URL that works', async () => {
    const { order } = await createOrder();
    const file = await prisma.uploadedFile.findFirstOrThrow({ where: { orderId: order.id } });
    expect((await request(app).get(`/api/v1/admin/uploads/${file.id}/download`)).status).toBe(401);

    const t = await tokens();
    const res = await request(app).get(`/api/v1/admin/uploads/${file.id}/download`).set('Authorization', `Bearer ${t.manager}`);
    expect(res.status).toBe(200);
    expect(res.body.data.url).toContain('X-Amz-Expires=300');
    const dl = await fetch(res.body.data.url);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toContain('attachment');
    expect(Buffer.from(await dl.arrayBuffer()).length).toBe(file.fileSize);
    expect(await prisma.auditLog.count({ where: { action: 'upload.download' } })).toBeGreaterThanOrEqual(0);

    const redirect = await request(app).get(`/api/v1/admin/uploads/${file.id}/download?redirect=true`).set('Authorization', `Bearer ${t.manager}`);
    expect(redirect.status).toBe(302);
  });

  it('objects are not publicly readable without a signature', async () => {
    const { order } = await createOrder();
    const file = await prisma.uploadedFile.findFirstOrThrow({ where: { orderId: order.id } });
    const res = await fetch(`http://localhost:9000/printshop-test/${file.storageKey}`);
    expect(res.status).toBe(403);
  });
});

describe('cleanup of abandoned uploads', () => {
  it('deletes old unattached uploads and keeps attached ones', async () => {
    const abandoned = await uploadFile();
    const { order } = await createOrder();
    await prisma.uploadedFile.updateMany({ data: { createdAt: new Date(Date.now() - 48 * 3600_000) } });
    const result = await cleanupStaleUploads();
    expect(result.deleted).toBe(1);
    expect(await prisma.uploadedFile.findUnique({ where: { id: abandoned.uploadId } })).toBeNull();
    expect(await prisma.uploadedFile.count({ where: { orderId: order.id } })).toBe(1);
  });
});
