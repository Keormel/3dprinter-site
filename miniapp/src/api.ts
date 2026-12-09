import { getInitData } from './telegram';

const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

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
  source: 'WEBSITE' | 'TELEGRAM_WEB3';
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

export interface Wallet {
  address: `0x${string}`;
  chainId: number;
  isVerified: boolean;
  verifiedAt: string | null;
  linkedAt: string;
}

export interface Network {
  chainId: number;
  name: string;
  testnet: boolean;
  nativeCurrency: string;
  explorerUrl: string;
}

export interface SiweNonce {
  nonce: string;
  domain: string;
  uri: string;
  version: '1';
  statement: string;
  chainIds: number[];
  issuedAt: string;
  expiresAt: string;
  maxValiditySeconds: number;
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

/** Exchanges Telegram initData for a short-lived Mini App session (once; reused until it expires). */
export function signIn(force = false): Promise<Profile> {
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

/** Authenticated request; re-authenticates once if the session expired. */
async function call<T>(method: string, path: string, body?: unknown): Promise<Paginated<T>> {
  await signIn();
  try {
    return await raw<T>(method, path, body);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await signIn(true);
      return raw<T>(method, path, body);
    }
    throw err;
  }
}

export const api = {
  me: () => call<Profile>('GET', '/telegram/me').then((r) => r.data),
  orders: (page = 1) => call<ClientOrder[]>('GET', `/telegram/orders?page=${page}&pageSize=20`),
  order: (ref: string | number) => call<ClientOrder>('GET', `/telegram/orders/${encodeURIComponent(String(ref))}`).then((r) => r.data),
  wallet: () => call<Wallet | null>('GET', '/web3/wallet').then((r) => r.data),
  networks: () => raw<Network[]>('GET', '/web3/networks', undefined, false).then((r) => r.data),
  siweNonce: () => call<SiweNonce>('POST', '/web3/auth/nonce').then((r) => r.data),
  siweVerify: (message: string, signature: string) => call<Wallet>('POST', '/web3/auth/verify', { message, signature }).then((r) => r.data),
  unlinkWallet: () => call<null>('DELETE', '/web3/wallet'),
};
