import type { OrderSource } from '@prisma/client';
import { prisma, type Tx } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { enqueueSync, moveStock } from '../lib/stock.js';
import { getSetting } from '../lib/settings.js';
import { priceOf, upsertCustomer } from '../lib/pricing.js';
import { movePoints, pointsFor } from './loyalty.js';

export const orderInclude = {
  items: true,
  shipment: { include: { carrier: { select: { id: true, name: true, trackingUrlTemplate: true } } } },
  refunds: true,
} as const;

/** Tell the website when an order that came from it changes stage here. */
export async function queueOrderStatus(tx: Tx, order: { id: string; source: string }) {
  if (order.source === 'WOOCOMMERCE') await enqueueSync(tx, 'PUSH_ORDER', order.id);
}

export async function queueReturns(tx: Tx, order: { id: string; source: string }) {
  if (order.source === 'WOOCOMMERCE') await enqueueSync(tx, 'PUSH_RETURNS', order.id);
}

export interface NewOrderInput {
  source: OrderSource;
  requireStock?: boolean;
  customerId?: string;
  checkout?: boolean;
  couponCode?: string;
  couponDiscount?: number;
  pointsRedeemed?: number;
  pointsDiscount?: number;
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
  items: { variantId?: string; sku?: string; quantity: number; unitPrice?: number; name?: string; extraCents?: number; pointShare?: number }[];
  userId?: string;
  /** Exchange: value of the pieces handed back, taken off this order. */
  exchangeOfId?: string;
  credit?: number;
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
    if (!variant && (input.requireStock || input.source === 'MANUAL')) throw notFound(`الصنف ${item.sku ?? ''}`);
    lines.push({
      variantId: variant?.id ?? null,
      name: variant?.product.name ?? item.name ?? 'صنف غير معرّف',
      sku: variant?.sku ?? item.sku ?? '-',
      color: variant?.color ?? '-',
      size: variant?.size ?? '-',
      unitPrice: item.unitPrice ?? (variant ? priceOf(variant) : 0),
      quantity: item.quantity, extraCents:item.extraCents ?? 0, pointShare:item.pointShare ?? 0,
    });
  }
  const subtotal = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity + line.extraCents/100, 0));
  const customer = input.customerId ? { id:input.customerId } : await upsertCustomer(tx, input.customerName, input.phone);
  const order = await tx.onlineOrder.create({
    data: {
      customerId: customer?.id,
      couponCode: input.couponCode || null, couponDiscount:input.couponDiscount,
      pointsRedeemed:input.pointsRedeemed, pointsDiscount:input.pointsDiscount,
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
      total: money(Math.max(0, subtotal - (input.credit ?? 0)) + input.shippingFee),
      exchangeOfId: input.exchangeOfId,
      exchangeCredit: Math.min(input.credit ?? 0, subtotal),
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
      skipSync: input.checkout,
      refId: order.id,
      userId: input.userId,
      allowNegative: !input.requireStock && input.source !== 'MANUAL',
    });
  }
  return order;
}

/** Cancel before delivery: everything goes back to stock. */
export async function cancelOnlineOrder(tx: Tx, orderId: string, userId?: string, fromBuyer = false) {
  await tx.$queryRaw`SELECT id FROM "OnlineOrder" WHERE id = ${orderId} FOR UPDATE`;
  const order = await tx.onlineOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw notFound('الطلب');
  if (fromBuyer && (order.status === 'SHIPPED' || order.prepaid || order.exchangeOfId))
    throw new HttpError(409, 'الطلب غير متاح للإلغاء من الموقع.');
  if (!['NEW', 'PREPARING', 'SHIPPED'].includes(order.status)) {
    throw new HttpError(409, 'الطلب اتسلّم بالفعل — سجّله كمرتجع بدل الإلغاء');
  }
  if (order.couponCode) await tx.coupon.updateMany({where:{code:order.couponCode,usedCount:{gt:0}},data:{usedCount:{decrement:1}}});
  if (order.pointsRedeemed && order.customerId) await movePoints(tx,{customerId:order.customerId,points:order.pointsRedeemed,
    kind:'ADJUST',note:`استرجاع نقاط إلغاء الطلب ${order.seq}`,userId});
  for (const item of order.items) {
    if (!item.variantId) continue;
    await moveStock(tx, { variantId: item.variantId, delta: item.quantity, reason: 'ONLINE_CANCEL', refId: order.id, userId });
  }
  await queueOrderStatus(tx, order);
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
  await queueOrderStatus(tx, order);
  return tx.onlineOrder.update({
    where: { id: order.id },
    data: { status: 'DELIVERED', deliveredAt, returnDeadline },
    include: orderInclude,
  });
}

export function paidValue(item: {unitPrice:unknown; extraCents:number; returnedQty:number}, quantity:number, skip=0) {
  return money(Number(item.unitPrice)*quantity + Math.min(quantity,Math.max(0,item.extraCents-item.returnedQty-skip))/100);
}

/** A piece came back inside the window: restock it immediately. */
export async function returnOrderItems(
  tx: Tx,
  orderId: string,
  entries: { itemId: string; quantity: number }[],
  userId?: string,
) {
  await tx.$queryRaw`SELECT id FROM "OnlineOrder" WHERE id = ${orderId} FOR UPDATE`;
  const order = await tx.onlineOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw notFound('الطلب');
  if (!['SHIPPED', 'DELIVERED', 'PARTIALLY_RETURNED'].includes(order.status)) {
    throw new HttpError(409, 'الطلب ده مش في حالة تسمح بالمرتجع');
  }
  let value = 0, restore = 0;
  for (const entry of entries) {
    const item = order.items.find((line) => line.id === entry.itemId);
    if (!item) throw notFound('الصنف');
    if (entry.quantity > item.quantity - item.returnedQty) {
      throw new HttpError(400, `الكمية المرتجعة أكبر من المطلوب: ${item.name}`);
    }
    value += paidValue(item, entry.quantity);
    const share = (n:number) => Math.floor(n * item.pointShare/item.quantity);
    restore += share(item.returnedQty + entry.quantity) - share(item.returnedQty);
    item.returnedQty += entry.quantity;
    await tx.onlineOrderItem.update({ where: { id: item.id }, data: { returnedQty: item.returnedQty } });
    if (item.variantId) {
      await moveStock(tx, { variantId: item.variantId, delta: entry.quantity, reason: 'ONLINE_RETURN', refId: order.id, userId });
    }
  }
  if (restore && order.customerId) await movePoints(tx,{customerId:order.customerId,points:restore,
    kind:'ADJUST',note:`نقاط القطع المرتجعة من طلب ${order.seq}`,userId});
  const everythingBack = order.items.every((item) => item.returnedQty >= item.quantity);
  await queueOrderStatus(tx, order);
  const updated = await tx.onlineOrder.update({
    where: { id: order.id },
    data: everythingBack ? { status: 'RETURNED', closedAt: new Date() } : { status: 'PARTIALLY_RETURNED' },
    include: orderInclude,
  });
  // `wasPaid`: a parcel refused at the door was never paid for, so nothing is owed back.
  return { order: updated, value: money(value), wasPaid: order.prepaid || order.status !== 'SHIPPED' };
}

/** Close every order whose return window has ended. Runs on a timer. */
export async function closeExpiredOrders() {
  const due = await prisma.onlineOrder.findMany({
    where: { returnsLog:{none:{status:'PENDING'}}, status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] }, returnDeadline: { lt: new Date() } },
    select: { id: true, source: true, customerId: true, items: { select: { unitPrice: true, quantity: true, returnedQty: true } } },
  });
  if (due.length === 0) return 0;
  let closed = 0;
  for (const order of due) {
    await prisma.$transaction(async (tx) => {
      // Only the run that actually closes the order gives the points, so they are never given twice.
      const changed = await tx.onlineOrder.updateMany({
        where: { id: order.id, returnsLog:{none:{status:'PENDING'}}, status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] } },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      if (changed.count === 0) return;
      await queueOrderStatus(tx, order);
      closed++;
      await awardClosedOrder(tx,order.id);
    });
  }
  return closed;
}

export async function awardClosedOrder(tx: Tx, id: string) {
  const order = await tx.onlineOrder.findUniqueOrThrow({where:{id},include:{items:true}});
  if (order.status !== 'CLOSED' || order.pointsEarned || !order.customerId) return 0;
  const kept = order.items.reduce((sum,l) => sum + paidValue(l,l.quantity-l.returnedQty),0);
  const customer = await tx.customer.findUniqueOrThrow({where:{id:order.customerId}});
  const points = await pointsFor(money(kept),customer.lifetimePoints);
  if (points > 0) {
    const changed = await tx.onlineOrder.updateMany({where:{id,pointsEarned:0},data:{pointsEarned:points}});
    if (changed.count) await movePoints(tx,{customerId:customer.id,points,kind:'EARN',note:`إقفال طلب رقم ${order.seq}`});
  }
  return points;
}
