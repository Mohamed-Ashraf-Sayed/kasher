import type { OrderSource } from '@prisma/client';
import { prisma, type Tx } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { moveStock } from '../lib/stock.js';
import { getSetting } from '../lib/settings.js';
import { priceOf, upsertCustomer } from '../lib/pricing.js';

export const orderInclude = {
  items: true,
  shipment: { include: { carrier: { select: { id: true, name: true, trackingUrlTemplate: true } } } },
} as const;

export interface NewOrderInput {
  source: OrderSource;
  externalId?: string;
  externalNumber?: string;
  customerName: string;
  phone: string;
  address: string;
  city?: string | null;
  notes?: string | null;
  shippingFee: number;
  prepaid: boolean;
  /** Each line points at a variant by id or SKU. unitPrice overrides the catalogue price (website promos). */
  items: { variantId?: string; sku?: string; quantity: number; unitPrice?: number; name?: string }[];
  userId?: string;
}

/** Create an online order and take its pieces out of sellable stock right away. */
export async function createOnlineOrder(tx: Tx, input: NewOrderInput) {
  const lines = [];
  for (const item of input.items) {
    const variant = await tx.variant.findFirst({
      where: item.variantId ? { id: item.variantId } : { sku: { equals: item.sku ?? '', mode: 'insensitive' } },
      include: { product: true },
    });
    // Website orders must never be dropped: keep an unknown SKU as a line without a variant.
    if (!variant && input.source === 'MANUAL') throw notFound(`الصنف ${item.sku ?? ''}`);
    lines.push({
      variantId: variant?.id ?? null,
      name: variant?.product.name ?? item.name ?? 'صنف غير معرّف',
      sku: variant?.sku ?? item.sku ?? '-',
      color: variant?.color ?? '-',
      size: variant?.size ?? '-',
      unitPrice: item.unitPrice ?? (variant ? priceOf(variant) : 0),
      quantity: item.quantity,
    });
  }
  const subtotal = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
  const customer = await upsertCustomer(tx, input.customerName, input.phone);
  const order = await tx.onlineOrder.create({
    data: {
      customerId: customer?.id,
      source: input.source,
      externalId: input.externalId,
      externalNumber: input.externalNumber,
      customerName: input.customerName,
      phone: input.phone,
      address: input.address,
      city: input.city || null,
      notes: input.notes || null,
      subtotal,
      shippingFee: input.shippingFee,
      total: money(subtotal + input.shippingFee),
      prepaid: input.prepaid,
      items: { create: lines },
    },
    include: orderInclude,
  });
  for (const line of lines) {
    if (!line.variantId) continue;
    await moveStock(tx, {
      variantId: line.variantId,
      delta: -line.quantity,
      reason: 'ONLINE_ORDER',
      refId: order.id,
      userId: input.userId,
      allowNegative: input.source !== 'MANUAL',
    });
  }
  return order;
}

/** Cancel before delivery: everything goes back to stock. */
export async function cancelOnlineOrder(tx: Tx, orderId: string, userId?: string) {
  const order = await tx.onlineOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw notFound('الطلب');
  if (!['NEW', 'PREPARING', 'SHIPPED'].includes(order.status)) {
    throw new HttpError(409, 'الطلب اتسلّم بالفعل — سجّله كمرتجع بدل الإلغاء');
  }
  for (const item of order.items) {
    if (!item.variantId) continue;
    await moveStock(tx, { variantId: item.variantId, delta: item.quantity, reason: 'ONLINE_CANCEL', refId: order.id, userId });
  }
  return tx.onlineOrder.update({
    where: { id: order.id },
    data: { status: 'CANCELLED', closedAt: new Date() },
    include: orderInclude,
  });
}

/** Delivery starts the return window. */
export async function markDelivered(tx: Tx, orderId: string, deliveredAt = new Date()) {
  const order = await tx.onlineOrder.findUnique({ where: { id: orderId } });
  if (!order) throw notFound('الطلب');
  if (order.status !== 'SHIPPED') throw new HttpError(409, 'لازم الطلب يكون اتشحن الأول');
  const { returnDays } = await getSetting('store');
  const returnDeadline = new Date(deliveredAt.getTime() + returnDays * 24 * 60 * 60 * 1000);
  return tx.onlineOrder.update({
    where: { id: order.id },
    data: { status: 'DELIVERED', deliveredAt, returnDeadline },
    include: orderInclude,
  });
}

/** A piece came back inside the window: restock it immediately. */
export async function returnOrderItems(
  tx: Tx,
  orderId: string,
  entries: { itemId: string; quantity: number }[],
  userId?: string,
) {
  const order = await tx.onlineOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw notFound('الطلب');
  if (!['SHIPPED', 'DELIVERED', 'PARTIALLY_RETURNED'].includes(order.status)) {
    throw new HttpError(409, 'الطلب ده مش في حالة تسمح بالمرتجع');
  }
  for (const entry of entries) {
    const item = order.items.find((line) => line.id === entry.itemId);
    if (!item) throw notFound('الصنف');
    if (entry.quantity > item.quantity - item.returnedQty) {
      throw new HttpError(400, `الكمية المرتجعة أكبر من المطلوب: ${item.name}`);
    }
    item.returnedQty += entry.quantity;
    await tx.onlineOrderItem.update({ where: { id: item.id }, data: { returnedQty: item.returnedQty } });
    if (item.variantId) {
      await moveStock(tx, { variantId: item.variantId, delta: entry.quantity, reason: 'ONLINE_RETURN', refId: order.id, userId });
    }
  }
  const everythingBack = order.items.every((item) => item.returnedQty >= item.quantity);
  return tx.onlineOrder.update({
    where: { id: order.id },
    data: everythingBack ? { status: 'RETURNED', closedAt: new Date() } : { status: 'PARTIALLY_RETURNED' },
    include: orderInclude,
  });
}

/** Close every order whose return window has ended. Runs on a timer. */
export async function closeExpiredOrders() {
  const result = await prisma.onlineOrder.updateMany({
    where: { status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] }, returnDeadline: { lt: new Date() } },
    data: { status: 'CLOSED', closedAt: new Date() },
  });
  return result.count;
}
