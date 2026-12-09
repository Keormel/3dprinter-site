import type { OrderStatus } from './api';

export const STATUS_TONE: Record<OrderStatus, 'new' | 'progress' | 'done' | 'cancelled'> = {
  NEW: 'new',
  REVIEWING: 'progress',
  IN_PRODUCTION: 'progress',
  COMPLETED: 'done',
  SHIPPED: 'done',
  CANCELLED: 'cancelled',
};

export const QUALITY_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  STANDARD: 'Standard',
  HIGH: 'High',
  ULTRA: 'Ultra',
};

export const POST_PROCESSING_LABELS: Record<string, string> = {
  support_removal: 'Support removal',
  sanding: 'Sanding',
  priming: 'Priming',
  painting: 'Painting',
};

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
