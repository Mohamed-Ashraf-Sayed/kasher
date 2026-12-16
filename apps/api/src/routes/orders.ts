import { Router } from 'express';
import { z } from 'zod';
import type { OrderStatus } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import {
  awardClosedOrder,
  cancelOnlineOrder,
  createOnlineOrder,
  markDelivered,
  orderInclude,
  queueOrderStatus,
  queueReturns,
  returnOrderItems,
} from '../services/orders.js';
import { money } from '../lib/http.js';
import { rateFor } from './carriers.js';
import { createShipment } from '../services/carriers.js';
import { audit } from '../lib/audit.js';
import { onlinePayment, onlineAmount, outstanding, recordOrderRefund } from '../services/online-money.js';
import { enqueueSync } from '../lib/stock.js';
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
  res.json(await prisma.$transaction(async (tx) => {
    const updated = await tx.onlineOrder.update({
      where: { id: order.id, status: 'NEW' }, data: { status: 'PREPARING' }, include: orderInclude,
    });
    await queueOrderStatus(tx, updated);
    return updated;
  }));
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
  const updated = await prisma.$transaction(async (tx) => {
    const updated = await tx.onlineOrder.update({
      where: { id: order.id, status: { in: ['NEW', 'PREPARING'] } },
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
    await queueOrderStatus(tx, updated);
    return updated;
  });
  res.json(updated);
});

ordersRouter.post('/orders/:id/deliver', async (req, res) => {
  res.json(await prisma.$transaction((tx) => markDelivered(tx, String(req.params.id))));
});

const returnBody = z.object({
  items: z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() })).min(1),
  /** Money handed back to the customer. Defaults to the value of the pieces when the order was paid. */
  refundAmount: onlineAmount.optional(),
  payment: onlinePayment.optional(),
  /** What the return trip cost the shop. */
  returnShippingCost: onlineAmount.default(0),
  note: z.string().trim().max(200).optional(),
  reason: z.string().trim().max(120).optional(),
  /** The website request these pieces answer, when the customer asked for the return online. */
  requestId: z.string().optional(),
});

ordersRouter.post('/orders/:id/return', async (req, res) => {
  const body = returnBody.parse(req.body);
  const order = await prisma.$transaction(async (tx) => {
    if (body.requestId) {
      const request = await tx.onlineReturn.findUnique({where:{id:body.requestId}});
      if (request?.replacement) throw new HttpError(409,'استخدم استلام الاستبدال للطلب ده');
      const claim = await tx.onlineReturn.updateMany({
        where: { id: body.requestId, orderId: String(req.params.id), status: 'PENDING' },
        data: { status: 'RECEIVED' },
      });
      if (!claim.count) throw new HttpError(409, 'طلب المرتجع ده اتقفل قبل كده');
    }
    if (!body.requestId && await tx.onlineReturn.count({where:{orderId:String(req.params.id),status:'PENDING'}}))
      throw new HttpError(409,'راجع طلبات الموقع المعلّقة قبل تسجيل مرتجع يدوي.');
    const before = await tx.onlineOrder.findUnique({ where: { id: String(req.params.id) }, include: { items: true } });
    const { order: returned, value, wasPaid } = await returnOrderItems(tx, String(req.params.id), body.items, req.user!.id);
    const amount = body.refundAmount ?? (wasPaid ? value : 0);
    if (amount > value) throw new HttpError(400, 'المبلغ المردود أكبر من قيمة القطع المرتجعة');
    if (amount > 0 && !wasPaid) throw new HttpError(409, 'الطرد لم يتم تحصيله');
    // Every online return is written down with its reason, so the returns report covers the shop's and the website's alike.
    const lines = body.items.map((entry) => {
      const item = before!.items.find((line) => line.id === entry.itemId)!;
      return { itemId: item.id, name: item.name, sku: item.sku, color: item.color, size: item.size, quantity: entry.quantity, unitPrice: Number(item.unitPrice) };
    });
    const pieces = lines.reduce((sum, line) => sum + line.quantity, 0);
    const log = { items: lines, pieces, value, refund: amount, status: 'RECEIVED' as const, decidedAt: new Date(), userId: req.user!.id };
    const entry = body.requestId
      ? await tx.onlineReturn.update({ where: { id: body.requestId }, data: { ...log, ...(body.reason ? { reason: body.reason } : {}) } })
      : await tx.onlineReturn.create({ data: { ...log, orderId: returned.id, source: 'STAFF', reason: body.reason || (before!.status === 'SHIPPED' ? 'رفض الاستلام' : null), note: body.note || null } });
    await recordOrderRefund(tx, req.user!, body.payment, returned, amount, body.returnShippingCost,
      [`مرتجع رقم ${entry.seq}`, body.note].filter(Boolean).join(' · '));
    if (body.requestId) await queueReturns(tx, returned);
    if (returned.source === 'WOOCOMMERCE' && amount > 0) await enqueueSync(tx, 'PUSH_REFUND', entry.id);
    await audit(tx, req.user, 'order.return', `مرتجع من طلب أونلاين رقم ${returned.seq} (${returned.customerName}) — اترد ${amount} ج.م`);
    return tx.onlineOrder.findUniqueOrThrow({ where: { id: returned.id }, include: orderInclude });
  });
  res.json(order);
});

// Claim and receive the actual piece before reserving a replacement. No payment on request.
ordersRouter.post('/online-returns/:id/exchange', requireCan('sell'), async (req,res) => {
  const { payment } = z.object({ payment:onlinePayment.optional() }).parse(req.body);
  const id = String(req.params.id);
  const result = await prisma.$transaction(async tx => {
    const claim = await tx.onlineReturn.updateMany({where:{id,status:'PENDING',source:'WEBSITE'},
      data:{status:'RECEIVED',decidedAt:new Date(),userId:req.user!.id}});
    if (!claim.count) throw new HttpError(409,'طلب الاستبدال اتقفل قبل كده');
    const entry = await tx.onlineReturn.findUniqueOrThrow({where:{id}});
    const choice = entry.replacement as {sku:string;price:number;shippingFee:number}|null;
    if (!choice || entry.pieces!==1) throw new HttpError(409,'طلب الاستبدال غير صالح');
    const item = await tx.variant.findUnique({where:{sku:choice.sku},include:{product:true}});
    if (!item?.product.active || item.quantity<1 || Number(item.product.webPrice ?? item.price ?? item.product.salePrice ?? item.product.price)!==choice.price)
      throw new HttpError(409,'سعر البديل أو توافره اتغير، راجع العميل قبل الاستلام.');
    const {order:original,value,wasPaid} = await returnOrderItems(tx,entry.orderId,
      entry.items as {itemId:string;quantity:number}[],req.user!.id);
    if (!wasPaid || value!==Number(entry.value) || original.source!=='WOOCOMMERCE') throw new HttpError(409,'راجع رصيد الاستبدال');
    const next=await createOnlineOrder(tx,{source:'WOOCOMMERCE',customerId:original.customerId ?? undefined,
      customerName:original.customerName,phone:original.phone,address:original.address,city:original.city,
      exchangeOfId:original.id,credit:value,shippingFee:choice.shippingFee,prepaid:false,
      items:[{variantId:item.id,quantity:1,unitPrice:choice.price}],requireStock:true,userId:req.user!.id,
      notes:`استبدال رقم ${entry.seq} من طلب الموقع ${original.externalNumber}`});
    const refund = money(value-Number(next.exchangeCredit));
    await recordOrderRefund(tx,req.user!,payment,original,refund,0,`فرق استبدال رقم ${entry.seq}`);
    await tx.onlineReturn.update({where:{id},data:{refund,replacementOrderId:next.id}});
    await enqueueSync(tx,'PUSH_EXCHANGE',id);
    await queueReturns(tx,original);
    if (refund>0) await enqueueSync(tx,'PUSH_REFUND',id);
    await audit(tx,req.user,'order.exchange.web',`استبدال ${entry.seq} للطلب ${original.seq} · البديل ${next.seq}`);
    return {number:next.seq,total:Number(next.total),refund};
  });
  res.status(201).json(result);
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
      returnShippingCost: onlineAmount.default(0),
      payment: onlinePayment.optional(),
    })
    .parse(req.body);

  const result = await prisma.$transaction(async (tx) => {
    if (await tx.onlineReturn.count({where:{orderId:String(req.params.id),status:'PENDING'}}))
      throw new HttpError(409,'راجع طلبات الموقع المعلّقة قبل تسجيل استبدال يدوي.');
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
    await recordOrderRefund(tx, req.user!, body.payment, original, refundDue, body.returnShippingCost, 'باقي رصيد الاستبدال');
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
  res.json(await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "OnlineOrder" WHERE id = ${order.id} FOR UPDATE`;
    if (await tx.onlineReturn.count({where:{orderId:order.id,status:'PENDING'}})) throw new HttpError(409,'راجع طلبات الإرجاع والاستبدال الأول');
    const updated = await tx.onlineOrder.update({
      where: { id: order.id, status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] } },
      data: { status: 'CLOSED', closedAt: new Date() },
      include: orderInclude,
    });
    await queueOrderStatus(tx, updated);
    updated.pointsEarned = await awardClosedOrder(tx,order.id);
    return updated;
  }));
});

/** Online returns: what customers asked for on the website, and what came back, with why. */
ordersRouter.get('/online-returns', async (_req, res) => {
  const rows = await prisma.onlineReturn.findMany({
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { order: { select: { id: true, seq: true, externalNumber: true, customerName: true, phone: true, status: true, source: true, prepaid: true, deliveredAt: true, shipment: true } } },
  });
  const list = rows.map(({ order: { shipment, ...order }, ...row }) => ({
    ...row, order, value: Number(row.value), refund: Number(row.refund),
    carrierDue: order.deliveredAt && shipment && !shipment.settlementId ? Math.max(0, outstanding(shipment)) : 0,
  }));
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
  // Money can be returned in a later month than the parcel.
  const refunds = await prisma.orderRefund.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { amount: true } });
  res.json({
    pending: list.filter((row) => row.status === 'PENDING').length,
    receivedThisMonth: received.filter((row) => (row.decidedAt ?? row.createdAt) >= monthStart).reduce((sum, row) => sum + row.pieces, 0),
    refundedThisMonth: Number(refunds._sum.amount ?? 0),
    rejected: list.filter((row) => row.status === 'REJECTED').length,
    reasons: [...reasons.values()].sort((one, other) => other.pieces - one.pieces),
    models: [...models.values()].sort((one, other) => other.pieces - one.pieces).slice(0, 8),
    list,
  });
});

// Record the full item value after physical receipt. No payment or inventory API is involved.
ordersRouter.post('/online-returns/:id/refund', requireCan('treasury'), async (req, res) => {
  const id = String(req.params.id);
  const { amount, payment } = z.object({ amount: onlineAmount.refine(n => n > 0), payment: onlinePayment.optional() }).parse(req.body);
  await prisma.$transaction(async (tx) => {
    // Claim the unpaid return atomically, including the amount staff confirmed.
    const claim = await tx.onlineReturn.updateMany({
      where: { id, source: 'WEBSITE', status: 'RECEIVED', refund: 0, value: amount,
        order: { OR: [{ deliveredAt: { not: null } }, { prepaid: true }] } },
      data: { refund: amount },
    });
    if (!claim.count) throw new HttpError(409, 'راجع حالة الاستلام وقيمة المرتجع وتأكد إن المبلغ ما اتسجّلش قبل كده');
    const { seq, order } = await tx.onlineReturn.findUniqueOrThrow({
      where: { id }, select: { seq: true, order: { select: { id: true, source: true, seq: true } } },
    });
    const note = `رد قيمة المرتجع رقم ${seq} بعد الاستلام`;
    const entry = await tx.onlineReturn.findUniqueOrThrow({where:{id}});
    if (entry.replacement) throw new HttpError(409,'تم استخدام القطعة كرصيد استبدال');
    await recordOrderRefund(tx, req.user!, payment, order, amount, 0, note);
    await audit(tx, req.user, 'order.return.refund', `${note} — طلب ${order.seq} — ${amount} ج.م`);
    await queueReturns(tx, order);
    if (order.source === 'WOOCOMMERCE') await enqueueSync(tx, 'PUSH_REFUND', id);
  });
  res.json({ ok: true });
});

ordersRouter.post('/online-returns/:id/reject', async (req, res) => {
  const body = z.object({ note: z.string().trim().min(2).max(200) }).parse(req.body);
  await prisma.$transaction(async (tx) => {
    const id = String(req.params.id);
    const changed = await tx.onlineReturn.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'REJECTED', note: body.note, decidedAt: new Date(), userId: req.user!.id },
    });
    if (!changed.count) throw new HttpError(409, 'طلب المرتجع ده اتقفل قبل كده');
    const { order } = await tx.onlineReturn.findUniqueOrThrow({ where: { id }, select: { order: { select: { id:true, source:true } } } });
    await queueReturns(tx, order);
    await audit(tx, req.user, 'order.return.reject', `رفض طلب مرتجع من الموقع: ${body.note}`);
  });
  res.json({ ok: true });
});
