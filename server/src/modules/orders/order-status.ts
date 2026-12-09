import type { OrderStatus } from '../../generated/prisma/enums.js';

/**
 * Order lifecycle state machine. Any status change must go through
 * OrderStatusService.changeStatus, which enforces these transitions.
 *
 *   NEW → REVIEWING → QUOTED → AWAITING_PAYMENT → PAID → IN_PRODUCTION → COMPLETED → SHIPPED
 *   (CANCELLED reachable from every non-terminal state before completion)
 */
export const ORDER_STATUSES: OrderStatus[] = [
  'NEW', 'REVIEWING', 'QUOTED', 'AWAITING_PAYMENT', 'PAID', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED', 'CANCELLED',
];

export const STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ['REVIEWING', 'QUOTED', 'CANCELLED'],
  REVIEWING: ['QUOTED', 'CANCELLED'],
  QUOTED: ['AWAITING_PAYMENT', 'REVIEWING', 'CANCELLED'],
  AWAITING_PAYMENT: ['PAID', 'QUOTED', 'CANCELLED'],
  PAID: ['IN_PRODUCTION', 'CANCELLED'],
  IN_PRODUCTION: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['SHIPPED'],
  SHIPPED: [],
  CANCELLED: [],
};

/** Statuses that require a confirmed final price. */
export const REQUIRES_FINAL_PRICE: ReadonlySet<OrderStatus> = new Set(['QUOTED', 'AWAITING_PAYMENT', 'PAID']);

/** After these statuses the price can no longer be changed. */
export const PRICE_LOCKED: ReadonlySet<OrderStatus> = new Set(['PAID', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED']);

export const ACTIVE_STATUSES: OrderStatus[] = ['NEW', 'REVIEWING', 'QUOTED', 'AWAITING_PAYMENT', 'PAID', 'IN_PRODUCTION'];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

/** Labels shown to clients on the public tracking page. */
export const PUBLIC_STATUS_LABELS: Record<OrderStatus, { en: string; ru: string }> = {
  NEW: { en: 'Received', ru: 'Заявка получена' },
  REVIEWING: { en: 'Under review', ru: 'На рассмотрении' },
  QUOTED: { en: 'Price confirmed', ru: 'Стоимость рассчитана' },
  AWAITING_PAYMENT: { en: 'Awaiting payment', ru: 'Ожидает оплаты' },
  PAID: { en: 'Paid', ru: 'Оплачен' },
  IN_PRODUCTION: { en: 'Printing', ru: 'В печати' },
  COMPLETED: { en: 'Ready', ru: 'Готов' },
  SHIPPED: { en: 'Shipped', ru: 'Отправлен' },
  CANCELLED: { en: 'Cancelled', ru: 'Отменён' },
};
