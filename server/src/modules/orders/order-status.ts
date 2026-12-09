import type { OrderStatus } from '../../generated/prisma/enums.js';

/**
 * Order lifecycle state machine. Any status change must go through
 * changeOrderStatus (order-status.service.ts), which enforces these transitions.
 *
 *   NEW → REVIEWING → IN_PRODUCTION → COMPLETED → SHIPPED
 *   (CANCELLED reachable from every state before completion)
 */
export const ORDER_STATUSES: OrderStatus[] = ['NEW', 'REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED', 'CANCELLED'];

export const STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ['REVIEWING', 'CANCELLED'],
  REVIEWING: ['IN_PRODUCTION', 'CANCELLED'],
  IN_PRODUCTION: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['SHIPPED'],
  SHIPPED: [],
  CANCELLED: [],
};

export const ACTIVE_STATUSES: OrderStatus[] = ['NEW', 'REVIEWING', 'IN_PRODUCTION'];

/** Progress steps shown to clients (timeline). CANCELLED is shown separately. */
export const TIMELINE_STEPS: OrderStatus[] = ['NEW', 'REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED'];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

/** Labels shown to clients (public tracking, Telegram, Mini App). */
export const PUBLIC_STATUS_LABELS: Record<OrderStatus, { en: string; ru: string }> = {
  NEW: { en: 'Order created', ru: 'Заявка получена' },
  REVIEWING: { en: 'Reviewing', ru: 'На рассмотрении' },
  IN_PRODUCTION: { en: 'In production', ru: 'В печати' },
  COMPLETED: { en: 'Completed', ru: 'Готов' },
  SHIPPED: { en: 'Shipped', ru: 'Отправлен' },
  CANCELLED: { en: 'Cancelled', ru: 'Отменён' },
};

/**
 * Client-facing timeline. Steps up to the current status are done; a cancelled order
 * shows the steps it reached before cancellation.
 */
export function buildTimeline(status: OrderStatus, reached: OrderStatus[]) {
  const reachedSet = new Set(reached);
  const currentIndex = TIMELINE_STEPS.indexOf(status);
  return TIMELINE_STEPS.map((step, i) => ({
    status: step,
    label: PUBLIC_STATUS_LABELS[step],
    state:
      status === 'CANCELLED'
        ? reachedSet.has(step) ? ('done' as const) : ('skipped' as const)
        : i < currentIndex ? ('done' as const) : i === currentIndex ? (status === 'SHIPPED' ? ('done' as const) : ('current' as const)) : ('pending' as const),
  }));
}
