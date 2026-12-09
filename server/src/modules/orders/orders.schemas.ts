import { z } from '../../openapi/zod.js';
import { FileRef, UploadInfo } from '../uploads/uploads.schemas.js';
import { OrderItemInput, PrintQualityEnum } from './order-items.js';
import { ORDER_STATUSES } from './order-status.js';

export const OrderStatusEnum = z.enum(ORDER_STATUSES as [string, ...string[]]).openapi('OrderStatus');
export const ORDER_SOURCES = ['WEBSITE', 'TELEGRAM_WEB3'] as const;
export const OrderSourceEnum = z.enum(ORDER_SOURCES).openapi('OrderSource');

/** Strips control characters (except newlines/tabs) from free text. */
export const cleanText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim());

export const EmailInput = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const PhoneInput = z.string().trim().regex(/^\+?[0-9 ()-]{6,24}$/, 'Invalid phone number');

export const ClientInput = z
  .strictObject({
    name: cleanText(120).pipe(z.string().min(1, 'Name is required')).openapi({ example: 'Alex' }),
    email: EmailInput.openapi({ example: 'alex@example.com' }),
    phone: PhoneInput.optional().openapi({ example: '+37360000000' }),
    telegramUsername: z
      .string()
      .trim()
      .transform((s) => s.replace(/^@/, ''))
      .pipe(z.string().regex(/^[A-Za-z0-9_]{5,32}$/, 'Invalid Telegram username'))
      .optional()
      .openapi({ example: 'alex_print' }),
  })
  .openapi('ClientInput');

export const CreateOrderBody = z
  .strictObject({
    client: ClientInput,
    items: z.array(OrderItemInput).min(1).max(50),
    files: z.array(FileRef).min(1, 'At least one 3D model file is required').max(50),
    comment: cleanText(4000).optional().openapi({ example: 'Please print this model as soon as possible.' }),
  })
  .openapi('CreateOrderRequest');

export const IdempotencyHeaders = z.object({
  'idempotency-key': z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,128}$/)
    .openapi({ description: 'Unique per order attempt (e.g. a UUID generated when the form is opened). Retries with the same key return the original result.', example: '8a6e0804-2bd0-4672-b79d-d97027f9071a' }),
});

export const CreateOrderResponse = z
  .object({
    orderNumber: z.number().int().openapi({ example: 1024 }),
    status: OrderStatusEnum,
    trackingToken: z.string().openapi({ description: 'Secret for the public tracking page. Shown only once.' }),
    trackingUrl: z.url(),
    createdAt: z.iso.datetime(),
    files: z.array(UploadInfo.pick({ id: true, originalName: true, fileSize: true, extension: true })),
  })
  .openapi('CreateOrderResponse');

// ───────────── Public tracking ─────────────

export const TrackingParams = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/).openapi({ param: { name: 'token', in: 'path' } }),
});

export const PublicOrder = z
  .object({
    orderNumber: z.number().int(),
    status: OrderStatusEnum,
    statusLabel: z.object({ en: z.string(), ru: z.string() }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    comment: z.string().nullable(),
    items: z.array(
      z.object({
        material: z.string(), color: z.string(), quantity: z.number().int(), printQuality: PrintQualityEnum,
        layerHeight: z.number(), infillPercentage: z.number().int(), postProcessing: z.array(z.string()),
      }),
    ),
    files: z.array(z.object({ name: z.string(), size: z.number().int() })),
    history: z.array(z.object({ status: OrderStatusEnum, label: z.object({ en: z.string(), ru: z.string() }), at: z.iso.datetime() })),
  })
  .openapi('PublicOrderTracking');

// ───────────── Admin ─────────────

const csvEnum = <T extends string>(values: readonly T[]) =>
  z
    .string()
    .transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values as [T, ...T[]])));

export const OrderListQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(200).optional().openapi({ description: 'Order number (1024 or #1024), client name, e-mail or phone' }),
    status: csvEnum(ORDER_STATUSES).optional().openapi({ type: 'string', description: 'One or more statuses, comma-separated', example: 'NEW,REVIEWING' }),
    source: csvEnum(ORDER_SOURCES).optional().openapi({ type: 'string', example: 'TELEGRAM_WEB3' }),
    clientId: z.uuid().optional(),
    materialId: z.string().max(64).optional().openapi({ description: 'Material UUID or slug' }),
    dateFrom: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(),
    dateTo: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(),
    sortBy: z.enum(['createdAt', 'updatedAt', 'orderNumber', 'status']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .openapi('OrderListQuery');

export const OrderSummary = z
  .object({
    id: z.uuid(), orderNumber: z.number().int(), status: OrderStatusEnum, source: OrderSourceEnum,
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
    client: z.object({ id: z.uuid(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), telegramUsername: z.string().nullable() }),
    materials: z.array(z.string()), totalQuantity: z.number().int(), fileCount: z.number().int(),
  })
  .openapi('OrderSummary');

export const HistoryEntry = z
  .object({
    id: z.uuid(), oldStatus: OrderStatusEnum.nullable(), newStatus: OrderStatusEnum,
    actorType: z.enum(['ADMIN', 'TELEGRAM', 'SYSTEM', 'CLIENT']), actorLabel: z.string().nullable(),
    changedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    comment: z.string().nullable(), createdAt: z.iso.datetime(),
  })
  .openapi('OrderStatusHistoryEntry');

export const OrderDetail = z
  .object({
    id: z.uuid(), orderNumber: z.number().int(), status: OrderStatusEnum, source: OrderSourceEnum,
    telegramUserId: z.string().nullable().openapi({ description: 'Telegram account of TELEGRAM_WEB3 orders' }),
    wallet: z.object({ address: z.string(), chainId: z.number().int(), verifiedAt: z.iso.datetime().nullable() }).nullable()
      .openapi({ description: 'Verified wallet linked to the client (Telegram clients)' }),
    customerComment: z.string().nullable(), adminComment: z.string().nullable(),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
    allowedTransitions: z.array(OrderStatusEnum),
    client: z.object({ id: z.uuid(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), telegramUsername: z.string().nullable() }),
    items: z.array(z.object({
      id: z.uuid(), materialId: z.uuid(), materialName: z.string(), color: z.string(), quantity: z.number().int(),
      printQuality: PrintQualityEnum, infillPercentage: z.number().int(), layerHeight: z.number(),
      additionalOptions: z.record(z.string(), z.unknown()),
    })),
    files: z.array(UploadInfo),
    notes: z.array(z.object({ id: z.uuid(), content: z.string(), createdAt: z.iso.datetime(), admin: z.object({ id: z.uuid(), name: z.string() }) })),
    statusHistory: z.array(HistoryEntry),
  })
  .openapi('OrderDetail');


export const UpdateOrderBody = z
  .strictObject({
    adminComment: cleanText(4000).nullable(),
  })
  .openapi('UpdateOrderRequest');

export const ChangeStatusBody = z
  .strictObject({ status: OrderStatusEnum, comment: cleanText(1000).optional() })
  .openapi('ChangeStatusRequest');

export const AddNoteBody = z.strictObject({ content: cleanText(4000).pipe(z.string().min(1)) }).openapi('AddNoteRequest');

export const ExportQuery = OrderListQuery.omit({ page: true, pageSize: true });
