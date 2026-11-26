import { Router } from 'express';
import { z } from 'zod';
import type { OrderStatus } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import {
  cancelOnlineOrder,
  createOnlineOrder,
  markDelivered,
  orderInclude,
  returnOrderItems,
} from '../services/orders.js';
import { createShipment } from '../services/carriers.js';
import { audit } from '../lib/audit.js';
import { getSetting } from '../lib/settings.js';

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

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
          fee: body.fee ?? carrier.defaultFee,
          codAmount: order.prepaid ? 0 : order.total,
        },
      },
    },
    include: orderInclude,
  });
  res.json(updated);
});

ordersRouter.post('/orders/:id/deliver', async (req, res) => {
  res.json(await prisma.$transaction((tx) => markDelivered(tx, String(req.params.id))));
});

ordersRouter.post('/orders/:id/return', async (req, res) => {
  const { items } = z
    .object({ items: z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() })).min(1) })
    .parse(req.body);
  const order = await prisma.$transaction(async (tx) => {
    const returned = await returnOrderItems(tx, String(req.params.id), items, req.user!.id);
    await audit(tx, req.user, 'order.return', `استلام مرتجع من طلب أونلاين رقم ${returned.seq} (${returned.customerName})`);
    return returned;
  });
  res.json(order);
});

ordersRouter.post('/orders/:id/cancel', async (req, res) => {
  if (req.user!.role !== 'ADMIN' && !(await getSetting('permissions')).cashierCanCancelOrders) {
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
