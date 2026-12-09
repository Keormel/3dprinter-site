import { describe, expect, it } from 'vitest';
import { buildTimeline, canTransition, STATUS_TRANSITIONS, ORDER_STATUSES } from '../src/modules/orders/order-status.js';
import { canSetStatus, hasPermission } from '../src/common/auth/permissions.js';
import { detectFileType } from '../src/modules/uploads/file-signature.js';
import { sanitizeFileName } from '../src/modules/uploads/uploads.service.js';
import { csvCell } from '../src/modules/orders/orders.admin.service.js';
import { escapeHtml, formatNewOrderMessage } from '../src/modules/telegram/format.js';
import { classifyTelegramError } from '../src/modules/notifications/notifications.service.js';
import { backoffStrategy } from '../src/workers/notification.worker.js';
import { RetryLaterError } from '../src/modules/notifications/notifications.service.js';
import { binaryStl } from './helpers.js';

describe('order status state machine', () => {
  it('allows the happy path', () => {
    const path = ['NEW', 'REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED'] as const;
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
  });
  it('blocks skipping steps and leaving terminal states', () => {
    expect(canTransition('NEW', 'IN_PRODUCTION')).toBe(false);
    expect(canTransition('NEW', 'SHIPPED')).toBe(false);
    expect(canTransition('SHIPPED', 'NEW')).toBe(false);
    expect(canTransition('CANCELLED', 'REVIEWING')).toBe(false);
    expect(canTransition('COMPLETED', 'CANCELLED')).toBe(false);
  });
  it('defines transitions for every status', () => {
    for (const s of ORDER_STATUSES) expect(STATUS_TRANSITIONS[s]).toBeDefined();
    expect(ORDER_STATUSES).toEqual(['NEW', 'REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED', 'CANCELLED']);
  });
  it('builds the client timeline', () => {
    expect(buildTimeline('REVIEWING', ['NEW', 'REVIEWING']).map((s) => s.state)).toEqual(['done', 'current', 'pending', 'pending', 'pending']);
    expect(buildTimeline('SHIPPED', []).every((s) => s.state === 'done')).toBe(true);
    expect(buildTimeline('CANCELLED', ['NEW', 'REVIEWING', 'CANCELLED']).map((s) => s.state))
      .toEqual(['done', 'done', 'skipped', 'skipped', 'skipped']);
  });
});

describe('RBAC', () => {
  it('limits MANAGER', () => {
    expect(hasPermission('MANAGER', 'orders:read')).toBe(true);
    expect(hasPermission('MANAGER', 'orders:delete')).toBe(false);
    expect(hasPermission('MANAGER', 'materials:write')).toBe(false);
    expect(hasPermission('MANAGER', 'settings:write')).toBe(false);
    expect(canSetStatus('MANAGER', 'IN_PRODUCTION')).toBe(true);
    expect(canSetStatus('MANAGER', 'CANCELLED')).toBe(false);
    expect(canSetStatus('MANAGER', 'REVIEWING')).toBe(true);
  });
  it('ADMIN cannot manage admins; SUPER_ADMIN can do everything', () => {
    expect(hasPermission('ADMIN', 'admins:manage')).toBe(false);
    expect(hasPermission('ADMIN', 'settings:write')).toBe(false);
    expect(hasPermission('SUPER_ADMIN', 'admins:manage')).toBe(true);
    expect(canSetStatus('ADMIN', 'CANCELLED')).toBe(true);
  });
});

describe('file type detection (content sniffing)', () => {
  it('accepts binary and ASCII STL', () => {
    const bin = binaryStl(2);
    expect(detectFileType('stl', bin, bin.length)?.format).toBe('stl-binary');
    const ascii = Buffer.from('solid cube\n facet normal 0 0 1\n outer loop\n');
    expect(detectFileType('stl', ascii, ascii.length)?.format).toBe('stl-ascii');
  });
  it('rejects a renamed non-model file', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(120).fill(0)]);
    expect(detectFileType('stl', png, png.length)).toBeNull();
    const exe = Buffer.from('MZ\x90\x00 this program cannot be run in DOS mode', 'latin1');
    expect(detectFileType('obj', exe, exe.length)).toBeNull();
    const bad = binaryStl(2);
    expect(detectFileType('stl', bad, bad.length + 10)).toBeNull(); // triangle count does not match size
  });
  it('detects OBJ, STEP and 3MF', () => {
    const obj = Buffer.from('# Blender\nmtllib a.mtl\no Cube\nv 1 1 1\nf 1 2 3\n');
    expect(detectFileType('obj', obj, obj.length)?.mime).toBe('model/obj');
    const step = Buffer.from('ISO-10303-21;\nHEADER;\n');
    expect(detectFileType('step', step, step.length)?.mime).toBe('model/step');
    expect(detectFileType('stp', step, step.length)?.mime).toBe('model/step');
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    expect(detectFileType('3mf', zip, zip.length)?.mime).toBe('model/3mf');
    expect(detectFileType('3mf', obj, obj.length)).toBeNull();
  });
  it('sanitizes file names', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\Users\\x\\model<1>.stl')).toBe('model_1_.stl');
    expect(sanitizeFileName('a'.repeat(300) + '.stl').length).toBe(200);
  });
});

describe('CSV export escaping', () => {
  it('escapes quotes/commas and neutralizes formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+123')).toBe("'+123");
    expect(csvCell(null)).toBe('');
  });
});

describe('Telegram helpers', () => {
  it('escapes client-provided text in messages', () => {
    expect(escapeHtml('<b>x</b> & "y"')).toBe('&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;');
    const msg = formatNewOrderMessage({
      orderNumber: 1024, status: 'NEW', source: 'WEBSITE', telegramUserId: null,
      customerComment: '<a href="http://evil">click</a>', createdAt: new Date('2026-12-09T10:00:00Z'),
      client: { name: '<script>', email: 'a@b.c', phone: '+373', telegramUsername: null },
      items: [{ materialNameSnapshot: 'PLA', color: 'black', quantity: 3, printQuality: 'HIGH', layerHeight: '0.16', infillPercentage: 20 }],
      files: [{ originalName: 'model_3d.stl', fileSize: 2048 }],
    });
    expect(msg).toContain('🌐 <b>NEW WEBSITE ORDER #1024</b>');
    expect(msg).toContain('Source: Website');
    expect(msg).not.toMatch(/price|€/i);
    expect(msg).toContain('09.12.2026');
    expect(msg).toContain('Quality: HIGH · 0.16mm');
    expect(msg).not.toContain('<script>');
    expect(msg).not.toContain('<a href');

    const web3 = formatNewOrderMessage({
      orderNumber: 1025, status: 'NEW', source: 'TELEGRAM_WEB3', telegramUserId: 123456789n,
      customerComment: null, createdAt: new Date('2026-12-09T10:00:00Z'),
      client: {
        name: 'Alex', email: null, phone: null, telegramUsername: 'alex_print',
        wallet: { address: '0x1234567890abcdef1234567890abcdef12345678', chainId: 8453, isVerified: true },
      },
      items: [{ materialNameSnapshot: 'PETG', color: 'white', quantity: 3, printQuality: 'STANDARD', layerHeight: '0.2', infillPercentage: 20 }],
      files: [],
    });
    expect(web3).toContain('💎 <b>NEW WEB3 ORDER #1025</b>');
    expect(web3).toContain('Telegram: @alex_print (ID <code>123456789</code>)');
    expect(web3).toContain('Wallet: <code>0x1234…5678</code> (Base, verified)');
  });
  it('classifies Telegram errors and computes backoff', () => {
    expect(classifyTelegramError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' })).toBe('permanent');
    expect(classifyTelegramError({ error_code: 502 })).toBe('retry');
    expect(classifyTelegramError(new Error('ECONNRESET'))).toBe('retry');
    expect(classifyTelegramError({ error_code: 429, parameters: { retry_after: 7 } })).toEqual({ retryAfterMs: 8000 });
    expect(backoffStrategy(1)).toBe(5_000);
    expect(backoffStrategy(2)).toBe(10_000);
    expect(backoffStrategy(4)).toBe(40_000);
    expect(backoffStrategy(20)).toBe(30 * 60_000);
    expect(backoffStrategy(1, 'telegram', new RetryLaterError('429', 12_000))).toBe(12_000);
  });
});
