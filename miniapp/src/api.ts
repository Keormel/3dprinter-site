import { getInitData, insideTelegram } from './telegram';
import {
  MOCK_CONFIG, MOCK_MATERIALS, MOCK_ORDERS, MOCK_PROFILE,
  mockCreateOrder, mockOrders, mockUploadFile,
} from './mock';

const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');
const DEMO_MODE = import.meta.env.DEV && !API_URL && !insideTelegram;

// ───────────── Types (mirror the backend's OpenAPI schemas) ─────────────

export type OrderStatus = 'NEW' | 'REVIEWING' | 'IN_PRODUCTION' | 'COMPLETED' | 'SHIPPED' | 'CANCELLED';
type Label = { en: string; ru: string };

export interface Profile {
  telegramUserId: string;
  username: string | null;
  firstName: string;
  profileConfirmed: boolean;
  contact: { name: string; email: string | null; phone: string | null };
}

export interface ClientOrder {
  id: string;
  orderNumber: number;
  source: 'WEBSITE' | 'TELEGRAM';
  status: OrderStatus;
  statusLabel: Label;
  createdAt: string;
  updatedAt: string;
  comment: string | null;
  items: {
    material: string;
    color: string;
    quantity: number;
    printQuality: string;
    layerHeight: number;
    infillPercentage: number;
    postProcessing: string[];
  }[];
  files: { name: string; size: number }[];
  timeline: { status: OrderStatus; label: Label; state: 'done' | 'current' | 'pending' | 'skipped' }[];
  history: { status: OrderStatus; label: Label; at: string }[];
}

export interface ShopConfig {
  acceptingOrders: boolean;
  allowedExtensions: string[];
  maxFileSizeMb: number;
  maxItemsPerOrder: number;
  maxQuantityPerItem: number;
  companyName: string;
  supportTelegram: string | null;
}

export interface MaterialColor {
  code: string;
  name: string;
  hex: string | null;
  available: boolean;
}

export interface Material {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  available: boolean;
  colors: MaterialColor[];
}

export interface PresignResult {
  uploadId: string;
  uploadToken: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
  maxFileSize: number;
}

export interface UploadInfo {
  id: string;
  originalName: string;
  extension: string;
  mimeType: string;
  fileSize: number;
  status: 'PENDING' | 'UPLOADED' | 'REJECTED';
  uploadedAt: string | null;
}

export interface OrderItemInput {
  materialId: string;
  color: string;
  quantity: number;
  printQuality: string;
  infillPercentage: number;
  postProcessing: string[];
}

export interface CreateOrderBody {
  items: OrderItemInput[];
  files: { uploadId: string; uploadToken: string }[];
  comment?: string;
  contact?: { name: string; email?: string; phone?: string };
}

export interface Paginated<T> {
  data: T;
  meta?: { pagination?: { page: number; pageSize: number; total: number; totalPages: number } };
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

// ───────────── Session ─────────────

let session: { token: string; expiresAt: number; user: Profile } | null = null;
let pending: Promise<Profile> | null = null;

export function signIn(force = false): Promise<Profile> {
  if (DEMO_MODE) return Promise.resolve(MOCK_PROFILE);
  if (!force && session && session.expiresAt - Date.now() > 60_000) return Promise.resolve(session.user);
  pending ??= (async () => {
    try {
      const initData = getInitData();
      if (!initData) throw new ApiError(401, 'NOT_IN_TELEGRAM', 'Open this app from the Telegram bot.');
      const res = await raw<{ token: string; expiresAt: string; user: Profile }>('POST', '/telegram/auth/verify', { initData }, false);
      session = { token: res.data.token, expiresAt: new Date(res.data.expiresAt).getTime(), user: res.data.user };
      return res.data.user;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

async function raw<T>(method: string, path: string, body?: unknown, auth = true): Promise<Paginated<T>> {
  if (!API_URL) throw new ApiError(0, 'NOT_CONFIGURED', 'VITE_API_URL is not configured.');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && session) headers.Authorization = `Bearer ${session.token}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error. Check your connection and try again.');
  }
  if (res.status === 204) return { data: null as T };
  const json = (await res.json().catch(() => null)) as { data?: T; meta?: Paginated<T>['meta']; error?: { code: string; message: string } } | null;
  if (!res.ok) {
    throw new ApiError(res.status, json?.error?.code ?? 'HTTP_ERROR', json?.error?.message ?? `Request failed (${res.status})`);
  }
  return { data: json?.data as T, meta: json?.meta };
}

async function call<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<Paginated<T>> {
  await signIn();
  const doCall = () => {
    if (!API_URL) throw new ApiError(0, 'NOT_CONFIGURED', 'VITE_API_URL is not configured.');
    const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (session) headers.Authorization = `Bearer ${session.token}`;
    return fetch(`${API_URL}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
    }).then(async (res) => {
      if (res.status === 204) return { data: null as T };
      const json = (await res.json().catch(() => null)) as { data?: T; meta?: Paginated<T>['meta']; error?: { code: string; message: string } } | null;
      if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'HTTP_ERROR', json?.error?.message ?? `Request failed (${res.status})`);
      return { data: json?.data as T, meta: json?.meta };
    });
  };
  try {
    return await doCall();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await signIn(true);
      return doCall();
    }
    throw err;
  }
}

// ───────────── Public endpoints (no auth needed) ─────────────

async function fetchPublic<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!API_URL) throw new ApiError(0, 'NOT_CONFIGURED', 'VITE_API_URL is not configured.');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit',
  }).catch(() => { throw new ApiError(0, 'NETWORK', 'Network error.'); });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'HTTP_ERROR', json?.error?.message ?? `Request failed (${res.status})`);
  return json?.data as T;
}

// ───────────── API ─────────────

export const api = {
  me: (): Promise<Profile> =>
    DEMO_MODE ? Promise.resolve(MOCK_PROFILE) : call<Profile>('GET', '/telegram/me').then((r) => r.data),

  orders: (page = 1): Promise<Paginated<ClientOrder[]>> =>
    DEMO_MODE ? Promise.resolve(mockOrders()) : call<ClientOrder[]>('GET', `/telegram/orders?page=${page}&pageSize=20`),

  order: (ref: string | number): Promise<ClientOrder> =>
    DEMO_MODE
      ? Promise.resolve(MOCK_ORDERS.find((o) => String(o.orderNumber) === String(ref)) ?? MOCK_ORDERS[0]!)
      : call<ClientOrder>('GET', `/telegram/orders/${encodeURIComponent(String(ref))}`).then((r) => r.data),

  config: (): Promise<ShopConfig> =>
    DEMO_MODE ? Promise.resolve(MOCK_CONFIG) : call<ShopConfig>('GET', '/telegram/config').then((r) => r.data),

  materials: (): Promise<Material[]> =>
    DEMO_MODE ? Promise.resolve(MOCK_MATERIALS) : fetchPublic<Material[]>('GET', '/materials'),

  presignUpload: (fileName: string, fileSize: number) =>
    fetchPublic<PresignResult>('POST', '/uploads/presign', { fileName, fileSize }),

  confirmUpload: (uploadId: string, uploadToken: string) =>
    fetchPublic<UploadInfo>('POST', '/uploads/confirm', { uploadId, uploadToken }),

  createOrder: (body: CreateOrderBody): Promise<{ orderNumber: number }> =>
    DEMO_MODE
      ? mockCreateOrder()
      : (() => {
          const idempotencyKey = crypto.randomUUID();
          return call<{ orderNumber: number }>('POST', '/telegram/orders', body, { 'Idempotency-Key': idempotencyKey }).then((r) => r.data);
        })(),
};

export async function uploadFile(file: File): Promise<{ uploadId: string; uploadToken: string; name: string; size: number }> {
  if (DEMO_MODE) return mockUploadFile(file);
  const presign = await api.presignUpload(file.name, file.size);
  await fetch(presign.uploadUrl, {
    method: presign.method,
    headers: presign.headers,
    body: file,
  }).then((res) => {
    if (!res.ok) throw new ApiError(res.status, 'UPLOAD_FAILED', 'File upload failed. Please try again.');
  });
  const confirmed = await api.confirmUpload(presign.uploadId, presign.uploadToken);
  if (confirmed.status === 'REJECTED') throw new ApiError(422, 'INVALID_FILE', 'The file was rejected. Please upload a valid 3D model.');
  return { uploadId: presign.uploadId, uploadToken: presign.uploadToken, name: confirmed.originalName, size: confirmed.fileSize };
}
