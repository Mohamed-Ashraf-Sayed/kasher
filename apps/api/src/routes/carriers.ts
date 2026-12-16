import { demoShipping } from '../services/carriers.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, Prisma } from '../db.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { onlinePayment, onlineAmount, outstanding, postOnlineMoney } from '../services/online-money.js';
import { audit } from '../lib/audit.js';

/** Shipments a carrier has delivered and collected cash for, but not yet handed over. */
const unsettledWhere = {
  settlementId: null,
  codAmount: { gt: 0 },
  order: { deliveredAt: { not: null }, status: { not: 'CANCELLED' as const } },
};

export const GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'القليوبية', 'الدقهلية', 'الشرقية', 'الغربية', 'المنوفية', 'البحيرة', 'كفر الشيخ',
  'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس', 'الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'سوهاج', 'قنا',
  'الأقصر', 'أسوان', 'البحر الأحمر', 'الوادي الجديد', 'مطروح', 'شمال سيناء', 'جنوب سيناء',
];

/** The governorate an address belongs to, found by name anywhere in the city field. */
const governorateOf = (city?: string | null) => GOVERNORATES.find((name) => city?.includes(name)) ?? null;

/** A carrier's price for an order's governorate (carrierId null = the price charged to the customer). */
export async function rateFor(carrierId: string | null, city?: string | null) {
  const governorate = governorateOf(city);
  if (!governorate) return null;
  const rate = await prisma.shippingRate.findFirst({ where: { governorate, carrierId } });
  return rate ? Number(rate.fee) : null;
}

export const carriersRouter = Router();
carriersRouter.use(requireAuth);

const carrierSchema = z.object({
  name: z.string().trim().min(2),
  code: z.string().trim().min(2).regex(/^[a-z0-9-]+$/, 'حروف إنجليزية صغيرة وأرقام فقط'),
  adapter: z.enum(['MANUAL', 'URGENT', 'JNT']).default('MANUAL'),
  active: z.boolean().default(true),
  defaultFee: z.number().min(0).default(0),
  phone: z.string().trim().nullish(),
  trackingUrlTemplate: z.string().trim().nullish(),
  apiBaseUrl: z.string().trim().nullish(),
  credentials: z.record(z.string(), z.string()).nullish(),
  notes: z.string().trim().nullish(),
});

carriersRouter.get('/carriers', async (req, res) => {
  const carriers = await prisma.carrier.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { shipments: true } }, shipments: { where: unsettledWhere, select: { codAmount: true, fee: true, remitted: true, deducted: true } } },
  });
  // API credentials are only ever sent to admins.
  const isAdmin = can(req.user, 'shipping');
  res.json(
    carriers.map(({ shipments: rows, ...carrier }) => {
      const shipments = rows.filter(s => outstanding(s) > 0);
      return {
        ...(isAdmin ? carrier : { ...carrier, credentials: null, apiBaseUrl: null }),
        demoShipping: Boolean(demoShipping(carrier.adapter)),
        // Cash the carrier is holding, and what is left after its own fees.
        due: {
          count: shipments.length,
          remaining: money(shipments.reduce((sum, s) => sum + outstanding(s), 0)),
          deducted: money(shipments.reduce((sum, s) => sum + Number(s.deducted), 0)),
          remitted: money(shipments.reduce((sum, s) => sum + Number(s.remitted), 0)),
          collected: money(shipments.reduce((sum, shipment) => sum + Number(shipment.codAmount), 0)),
          fees: money(shipments.reduce((sum, shipment) => sum + Number(shipment.fee), 0)),
        },
      };
    }),
  );
});

const toData = (body: Partial<z.infer<typeof carrierSchema>>) => ({
  ...body,
  phone: body.phone || null,
  trackingUrlTemplate: body.trackingUrlTemplate || null,
  apiBaseUrl: body.apiBaseUrl || null,
  notes: body.notes || null,
  credentials: body.credentials ?? undefined,
});

carriersRouter.post('/carriers', requireCan('shipping'), async (req, res) => {
  const body = carrierSchema.parse(req.body);
  res.status(201).json(await prisma.carrier.create({ data: { ...toData(body), name: body.name, code: body.code } }));
});

carriersRouter.patch('/carriers/:id', requireCan('shipping'), async (req, res) => {
  const body = carrierSchema.partial().parse(req.body);
  res.json(await prisma.carrier.update({ where: { id: String(req.params.id) }, data: toData(body) }));
});

carriersRouter.get('/carriers/:id/unsettled', requireCan('shipping'), async (req, res) => {
  const shipments = await prisma.shipment.findMany({
    where: { ...unsettledWhere, carrierId: String(req.params.id) },
    include: { order: { select: { seq: true, customerName: true, deliveredAt: true } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json(shipments.filter(s => outstanding(s) > 0).map(s => ({ ...s, remaining: outstanding(s) })));
});

/** The carrier handed over cash: mark the shipments it covers as settled. */
carriersRouter.post('/carriers/:id/settle', requireCan('shipping'), async (req, res) => {
  const body = z.object({
    shipmentIds: z.array(z.string().min(1)).min(1),
    amount: onlineAmount.refine(n => n > 0),
    note: z.string().trim().max(200).optional(),
    payment: onlinePayment,
    expected: onlineAmount.optional(),
  }).parse(req.body);
  const carrier = await prisma.carrier.findUnique({ where: { id: String(req.params.id) } });
  if (!carrier) throw notFound('شركة الشحن');
  const settlement = await prisma.$transaction(async (tx) => {
    // Use the same row locks as carrier-funded returns. Allocate partial cash oldest first.
    await tx.$queryRaw`SELECT id FROM "Shipment" WHERE "carrierId" = ${carrier.id}
      AND id IN (${Prisma.join(body.shipmentIds)}) ORDER BY id FOR UPDATE`;
    const rows = await tx.shipment.findMany({
      where: { ...unsettledWhere, carrierId: carrier.id, id: { in: body.shipmentIds } },
      include: { order: { select: { seq: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (rows.length !== body.shipmentIds.length || rows.some(s => outstanding(s) <= 0))
      throw new HttpError(409, 'فيه شحنات اتسوّت قبل كده — حدّث الصفحة');
    const total = money(rows.reduce((sum, s) => sum + outstanding(s), 0));
    if (body.expected !== undefined && body.expected !== total)
      throw new HttpError(409, 'اتغير الرصيد المستحق. حدّث الصفحة وراجع التوريدات قبل التأكيد');
    if (body.amount > total)
      throw new HttpError(409, 'المبلغ أكبر من صافي المستحق عند الشركة');
    const created = await tx.carrierSettlement.create({ data: { carrierId: carrier.id, amount: body.amount, note: body.note || null } });
    const allocations: string[] = [];
    let left = body.amount;
    for (const row of rows) {
      if (!left) break;
      const due = outstanding(row);
      const amount = Math.min(left, due);
      await tx.shipment.update({ where: { id: row.id }, data: {
        remitted: { increment: amount }, settlementId: amount === due ? created.id : null,
      } });
      allocations.push(`W-${String(row.order.seq).padStart(5, '0')} (${amount})`);
      left = money(left - amount);
    }
    await postOnlineMoney(tx, req.user!, body.payment, created, body.amount,
      [`توريد من ${carrier.name}`, allocations.join('، '), body.note].filter(Boolean).join(' · '));
    return created;
  });
  res.status(201).json(settlement);
});

carriersRouter.get('/shipping-rates', async (_req, res) => {
  const rates = await prisma.shippingRate.findMany();
  res.json({ governorates: GOVERNORATES, rates: rates.map((rate) => ({ governorate: rate.governorate, carrierId: rate.carrierId, fee: Number(rate.fee) })) });
});

/** Save the whole price table at once. */
carriersRouter.put('/shipping-rates', requireCan('shipping'), async (req, res) => {
  const { rates } = z
    .object({ rates: z.array(z.object({ governorate: z.string().refine((name) => GOVERNORATES.includes(name)), carrierId: z.string().nullable(), fee: z.number().min(0) })) })
    .parse(req.body);
  await prisma.$transaction([prisma.shippingRate.deleteMany(), prisma.shippingRate.createMany({ data: rates })]);
  await audit(prisma, req.user, 'shipping.rates', `تحديث جدول أسعار الشحن (${rates.length} سعر)`);
  res.json({ saved: rates.length });
});
