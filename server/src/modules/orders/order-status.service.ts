import { prisma } from '../../database/prisma.js';
import { AppError, Errors } from '../../lib/errors.js';
import type { Actor } from '../../common/http/types.js';
import { canSetStatus } from '../../common/auth/permissions.js';
import type { OrderStatus } from '../../generated/prisma/enums.js';
import { audit } from '../audit/audit.service.js';
import { publishOrderEvent } from '../../websocket/events.js';
import { createStatusChangedNotification, dispatchNotifications } from '../notifications/notifications.service.js';
import { canTransition, REQUIRES_FINAL_PRICE, STATUS_TRANSITIONS } from './order-status.js';

export interface StatusChangeResult {
  id: string;
  orderNumber: number;
  oldStatus: OrderStatus;
  newStatus: OrderStatus;
  updatedAt: Date;
}

/**
 * The only code path that changes an order's status. Validates the transition and the
 * actor's role, applies side effects, writes OrderStatusHistory + AuditLog atomically,
 * then publishes real-time events.
 */
export async function changeOrderStatus(
  orderId: string,
  newStatus: OrderStatus,
  actor: Actor,
  options: { comment?: string } = {},
): Promise<StatusChangeResult> {
  if (actor.role && !canSetStatus(actor.role, newStatus)) {
    throw Errors.forbidden(`Your role cannot set status ${newStatus}`);
  }

  const { result, notificationId } = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, deletedAt: null } });
    if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');

    if (order.status === newStatus) {
      throw Errors.unprocessable('STATUS_UNCHANGED', `Order is already ${newStatus}`);
    }
    if (!canTransition(order.status, newStatus)) {
      throw Errors.unprocessable(
        'INVALID_STATUS_TRANSITION',
        `Cannot change status from ${order.status} to ${newStatus}`,
        { from: order.status, to: newStatus, allowed: STATUS_TRANSITIONS[order.status] },
      );
    }
    if (REQUIRES_FINAL_PRICE.has(newStatus) && !order.finalPrice) {
      throw Errors.unprocessable('FINAL_PRICE_REQUIRED', `Set the final price before moving the order to ${newStatus}`);
    }

    const now = new Date();
    // Optimistic concurrency: only succeeds if nobody changed the status meanwhile.
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: order.status, deletedAt: null },
      data: {
        status: newStatus,
        ...(newStatus === 'PAID' ? { paymentStatus: 'PAID' } : {}),
        ...(newStatus === 'AWAITING_PAYMENT' && order.paymentStatus === 'UNPAID' ? { paymentStatus: 'PENDING' } : {}),
        ...(newStatus === 'QUOTED' && !order.priceConfirmedAt ? { priceConfirmedAt: now } : {}),
        ...(newStatus === 'COMPLETED' ? { completedAt: now } : {}),
      },
    });
    if (updated.count !== 1) {
      throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Order was modified by someone else; reload and try again');
    }

    const history = await tx.orderStatusHistory.create({
      data: {
        orderId,
        oldStatus: order.status,
        newStatus,
        changedById: actor.adminId ?? null,
        actorType: actor.type,
        actorLabel: actor.label,
        comment: options.comment ?? null,
      },
    });
    await audit(
      actor,
      { action: 'order.status_change', entityType: 'order', entityId: orderId, metadata: { from: order.status, to: newStatus } },
      tx,
    );
    const notificationId = await createStatusChangedNotification(tx, {
      orderId, historyId: history.id, from: order.status, to: newStatus, actorLabel: actor.label,
    });
    const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { updatedAt: true } });

    return {
      result: { id: orderId, orderNumber: order.orderNumber, oldStatus: order.status, newStatus, updatedAt: fresh.updatedAt },
      notificationId,
    };
  });

  await publishOrderEvent('order.status.changed', {
    id: result.id,
    orderNumber: result.orderNumber,
    oldStatus: result.oldStatus,
    newStatus: result.newStatus,
    changedBy: actor.label,
    updatedAt: result.updatedAt,
  });
  await dispatchNotifications([notificationId]);
  return result;
}
