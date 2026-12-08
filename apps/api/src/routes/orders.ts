import { Router } from 'express';
import { z } from 'zod';
import type { OrderStatus } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import {
  cancelOnlineOrder,
  createOnlineOrder,
  markDelivered,
  orderInclude,
  queueOrderStatus,
  returnOrderItems,
} from '../services/orders.js';
import { money } from '../lib/http.js';
import { rateFor } from './carriers.js';
import { createShipment } from '../services/carriers.js';
import { audit } from '../lib/audit.js';
import { getSetting } from '../lib/settings.js';

export const ordersRouter = Router();
ordersRouter.use(requireAuth);
ordersRouter.use('/orders', requireCan('sell'));

/** The tabs staff work from. "window" is the pending/return-period queue. */
const groups: Record<string, OrderStatus[]> = {
  new: ['NEW', 'PREPARING'],
  shipping: ['SHIPPED'],
  window: ['DELIVERED', 'PARTIALLY_RETURNED'],
  closed: ['CLOSED'],
  returned: ['RETURNED', 'CANCELLED'],
};

ordersRouter.get('/orders/counts', async (_req, res) => {
  const rows = await prisma.onlineOrder.groupBy({ by: ['status'], _count: true });
  const counts = Object.fromEntries(
    Object.entries(groups).map(([group, statuses]) => [
      group,
      rows.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count, 0),
    ]),
  );
  res.json(counts);
});

ordersRouter.get('/orders', async (req, res) => {
  const group = String(req.query.group ?? 'new');
  const q = String(req.query.q ?? '').trim();
  const statuses = groups[group];
  if (!statuses) throw new HttpError(400, 'تبويب غير معروف');
  const orders = await prisma.onlineOrder.findMany({
    where: {
      status: { in: statuses },
      ...(q
        ? {
            OR: [
              { customerName: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q } },
              { externalNumber: { contains: q } },
              { shipment: { trackingNumber: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    include: orderInclude,
    orderBy: group === 'window' ? { returnDeadline: 'asc' } : { createdAt: 'desc' },
    take: 150,
  });
  res.json(orders);
});

ordersRouter.post('/orders', async (req, res) => {
  const body = z
    .object({
      customerName: z.string().trim().min(2),
      phone: z.string().trim().min(8),
      address: z.string().trim().min(3),
      city: z.string().trim().optional(),
      notes: z.string().trim().optional(),
      shippingFee: z.number().min(0).default(0),
      prepaid: z.boolean().default(false),
      items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().positive() })).min(1),
    })
    .parse(req.body);
  const order = await prisma.$transaction((tx) =>
    createOnlineOrder(tx, { ...body, source: 'MANUAL', userId: req.user!.id }),
  );
  res.status(201).json(order);
});

ordersRouter.post('/orders/:id/prepare', async (req, res) => {
  const order = await prisma.onlineOrder.findUnique({ where: { id: String(req.params.id) } });
  if (!order) throw notFound('الطلب');
  if (order.status !== 'NEW') throw new HttpError(409, 'الطلب مش جديد');
  res.json(
    await prisma.onlineOrder.update({ where: { id: order.id }, data: { status: 'PREPARING' }, include: orderInclude }),
  );
});

ordersRouter.post('/orders/:id/ship', async (req, res) => {
  const body = z
    .object({
      carrierId: z.string(),
      trackingNumber: z.string().trim().max(60).optional(),
      fee: z.number().min(0).optional(),
    })
    .parse(req.body);
  const order = await prisma.onlineOrder.findUnique({ where: { id: String(req.params.id) } });
  if (!order) throw notFound('الطلب');
  if (!['NEW', 'PREPARING'].includes(order.status)) throw new HttpError(409, 'الطلب اتشحن قبل كده');
  const carrier = await prisma.carrier.findUnique({ where: { id: body.carrierId } });
  if (!carrier || !carrier.active) throw notFound('شركة الشحن');

  const { trackingNumber } = await createShipment({ carrier, order, trackingNumber: body.trackingNumber });
  const updated = await prisma.onlineOrder.update({
    where: { id: order.id },
    data: {
      status: 'SHIPPED',
      shippedAt: new Date(),
      shipment: {
        create: {
          carrierId: carrier.id,
          trackingNumber,
          fee: body.fee ?? (await rateFor(carrier.id, order.city)) ?? carrier.defaultFee,
          codAmount: order.prepaid ? 0 : order.total,
        },
      },
    },
    include: orderInclude,
  });
  await queueOrderStatus(prisma, updated);
  res.json(updated);
});

ordersRouter.post('/orders/:id/deliver', async (req, res) => {
  res.json(await prisma.$transaction((tx) => markDelivered(tx, String(req.params.id))));
});

const returnBody = z.object({
  items: z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() })).min(1),
  /** Money handed back to the customer. Defaults to the value of the pieces when the order was paid. */
  refundAmount: z.number().min(0).optional(),
  /** What the return trip cost the shop. */
  returnShippingCost: z.number().min(0).default(0),
  note: z.string().trim().max(200).optional(),
  reason: z.string().trim().max(120).optional(),
  /** The website request these pieces answer, when the customer asked for the return online. */
  requestId: z.string().optional(),
});

ordersRouter.post('/orders/:id/return', async (req, res) => {
  const body = returnBody.parse(req.body);
  const order = await prisma.$transaction(async (tx) => {
    const request = body.requestId ? await tx.onlineReturn.findFirst({ where: { id: body.requestId, orderId: String(req.params.id), status: 'PENDING' } }) : null;
    if (body.requestId && !request) throw new HttpError(409, 'طلب المرتجع ده اتقفل قبل كده');
    const before = await tx.onlineOrder.findUnique({ where: { id: String(req.params.id) }, include: { items: true } });
    const { order: returned, value, wasPaid } = await returnOrderItems(tx, String(req.params.id), body.items, req.user!.id);
    const amount = body.refundAmount ?? (wasPaid ? value : 0);
    if (amount > value) throw new HttpError(400, 'المبلغ المردود أكبر من قيمة القطع المرتجعة');
    if (amount > 0 || body.returnShippingCost > 0) {
      await tx.orderRefund.create({
        data: { orderId: returned.id, amount, shippingCost: body.returnShippingCost, note: body.note || null, userId: req.user!.id },
      });
    }
    // Every online return is written down with its reason, so the returns report covers the shop's and the website's alike.
    const lines = body.items.map((entry) => {
      const item = before!.items.find((line) => line.id === entry.itemId)!;
      return { itemId: item.id, name: item.name, sku: item.sku, color: item.color, size: item.size, quantity: entry.quantity, unitPrice: Number(item.unitPrice) };
    });
    const pieces = lines.reduce((sum, line) => sum + line.quantity, 0);
    const log = { items: lines, pieces, value, refund: amount, status: 'RECEIVED' as const, decidedAt: new Date(), userId: req.user!.id };
    if (request) await tx.onlineReturn.update({ where: { id: request.id }, data: { ...log, reason: body.reason || request.reason } });
    else await tx.onlineReturn.create({ data: { ...log, orderId: returned.id, source: 'STAFF', reason: body.reason || (before!.status === 'SHIPPED' ? 'رفض الاستلام' : null), note: body.note || null } });
    await audit(tx, req.user, 'order.return', `مرتجع من طلب أونلاين رقم ${returned.seq} (${returned.customerName}) — اترد ${amount} ج.م`);
    return tx.onlineOrder.findUniqueOrThrow({ where: { id: returned.id }, include: orderInclude });
  });
  res.json(order);
});

/**
 * Exchange on an online order: the returned pieces become credit on a new order
 * that ships the replacements. Credit left over is refunded.
 */
ordersRouter.post('/orders/:id/exchange', async (req, res) => {
  const body = z
    .object({
      returns: returnBody.shape.items,
      items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().positive() })).min(1),
      shippingFee: z.number().min(0).default(0),
      returnShippingCost: z.number().min(0).default(0),
    })
    .parse(req.body);

  const result = await prisma.$transaction(async (tx) => {
    const { order: original, value, wasPaid } = await returnOrderItems(tx, String(req.params.id), body.returns, req.user!.id);
    const credit = wasPaid ? value : 0;
    const replacement = await createOnlineOrder(tx, {
      source: 'MANUAL',
      customerName: original.customerName,
      phone: original.phone,
      address: original.address,
      city: original.city,
      notes: `استبدال من طلب رقم ${original.seq}`,
      shippingFee: body.shippingFee,
      prepaid: false,
      items: body.items,
      userId: req.user!.id,
      exchangeOfId: original.id,
      credit,
    });
    const refundDue = money(credit - Number(replacement.exchangeCredit));
    if (refundDue > 0 || body.returnShippingCost > 0) {
      await tx.orderRefund.create({
        data: { orderId: original.id, amount: refundDue, shippingCost: body.returnShippingCost, note: 'باقي رصيد الاستبدال', userId: req.user!.id },
      });
    }
    await audit(tx, req.user, 'order.exchange', `استبدال من طلب رقم ${original.seq} بطلب رقم ${replacement.seq} — رصيد ${credit} ج.م`);
    return { order: replacement, credit, refundDue };
  });
  res.status(201).json(result);
});

ordersRouter.post('/orders/:id/cancel', async (req, res) => {
  if (!can(req.user, 'unlimited') && !(await getSetting('permissions')).cashierCanCancelOrders) {
    throw new HttpError(403, 'إلغاء الطلبات محتاج المدير');
  }
  const order = await prisma.$transaction(async (tx) => {
    const cancelled = await cancelOnlineOrder(tx, String(req.params.id), req.user!.id);
    await audit(tx, req.user, 'order.cancel', `إلغاء طلب أونلاين رقم ${cancelled.seq} (${cancelled.customerName})`);
    return cancelled;
  });
  res.json(order);
});

/** Close early, before the window ends (customer confirmed they are keeping it). */
ordersRouter.post('/orders/:id/close', async (req, res) => {
  const order = await prisma.onlineOrder.findUnique({ where: { id: String(req.params.id) } });
  if (!order) throw notFound('الطلب');
  if (!['DELIVERED', 'PARTIALLY_RETURNED'].includes(order.status)) {
    throw new HttpError(409, 'الطلب مش في فترة المرتجع');
  }
  res.json(
    await prisma.onlineOrder.update({
      where: { id: order.id },
      data: { status: 'CLOSED', closedAt: new Date() },
      include: orderInclude,
    }),
  );
});

/** Online returns: what customers asked for on the website, and what came back, with why. */
ordersRouter.get('/online-returns', async (_req, res) => {
  const rows = await prisma.onlineReturn.findMany({
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { order: { select: { id: true, seq: true, externalNumber: true, customerName: true, phone: true, status: true, source: true, prepaid: true } } },
  });
  const list = rows.map((row) => ({ ...row, value: Number(row.value), refund: Number(row.refund) }));
  const received = list.filter((row) => row.status === 'RECEIVED');
  const reasons = new Map<string, { reason: string; pieces: number; count: number }>();
  for (const row of list.filter((entry) => entry.status !== 'REJECTED')) {
    const key = row.reason?.split(' — ')[0] || 'بدون سبب';
    const slot = reasons.get(key) ?? { reason: key, pieces: 0, count: 0 };
    slot.pieces += row.pieces;
    slot.count++;
    reasons.set(key, slot);
  }
  const models = new Map<string, { name: string; pieces: number }>();
  for (const row of received) {
    for (const line of row.items as { name: string; quantity: number }[]) {
      const slot = models.get(line.name) ?? { name: line.name, pieces: 0 };
      slot.pieces += line.quantity;
      models.set(line.name, slot);
    }
  }
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  res.json({
    pending: list.filter((row) => row.status === 'PENDING').length,
    receivedThisMonth: received.filter((row) => (row.decidedAt ?? row.createdAt) >= monthStart).reduce((sum, row) => sum + row.pieces, 0),
    refundedThisMonth: received.filter((row) => (row.decidedAt ?? row.createdAt) >= monthStart).reduce((sum, row) => sum + row.refund, 0),
    rejected: list.filter((row) => row.status === 'REJECTED').length,
    reasons: [...reasons.values()].sort((one, other) => other.pieces - one.pieces),
    models: [...models.values()].sort((one, other) => other.pieces - one.pieces).slice(0, 8),
    list,
  });
});

ordersRouter.post('/online-returns/:id/reject', async (req, res) => {
  const body = z.object({ note: z.string().trim().min(2).max(200) }).parse(req.body);
  const changed = await prisma.onlineReturn.updateMany({ where: { id: String(req.params.id), status: 'PENDING' }, data: { status: 'REJECTED', note: body.note, decidedAt: new Date(), userId: req.user!.id } });
  if (changed.count === 0) throw new HttpError(409, 'طلب المرتجع ده اتقفل قبل كده');
  await audit(prisma, req.user, 'order.return.reject', `رفض طلب مرتجع من الموقع: ${body.note}`);
  res.json({ ok: true });
});
