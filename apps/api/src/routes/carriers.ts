import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { audit } from '../lib/audit.js';

/** Shipments a carrier has delivered and collected cash for, but not yet handed over. */
const unsettledWhere = {
  settlementId: null,
  codAmount: { gt: 0 },
  order: { status: { in: ['DELIVERED', 'PARTIALLY_RETURNED', 'CLOSED'] as ('DELIVERED' | 'PARTIALLY_RETURNED' | 'CLOSED')[] } },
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
    include: { _count: { select: { shipments: true } }, shipments: { where: unsettledWhere, select: { codAmount: true, fee: true } } },
  });
  // API credentials are only ever sent to admins.
  const isAdmin = can(req.user, 'shipping');
  res.json(
    carriers.map(({ shipments, ...carrier }) => ({
      ...(isAdmin ? carrier : { ...carrier, credentials: null, apiBaseUrl: null }),
      // Cash the carrier is holding, and what is left after its own fees.
      due: {
        count: shipments.length,
        collected: money(shipments.reduce((sum, shipment) => sum + Number(shipment.codAmount), 0)),
        fees: money(shipments.reduce((sum, shipment) => sum + Number(shipment.fee), 0)),
      },
    })),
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
  res.json(shipments);
});

/** The carrier handed over cash: mark the shipments it covers as settled. */
carriersRouter.post('/carriers/:id/settle', requireCan('shipping'), async (req, res) => {
  const body = z
    .object({ shipmentIds: z.array(z.string()).min(1), amount: z.number().min(0), note: z.string().trim().max(200).optional() })
    .parse(req.body);
  const carrier = await prisma.carrier.findUnique({ where: { id: String(req.params.id) } });
  if (!carrier) throw notFound('شركة الشحن');

  const settlement = await prisma.$transaction(async (tx) => {
    const created = await tx.carrierSettlement.create({ data: { carrierId: carrier.id, amount: body.amount, note: body.note || null } });
    const updated = await tx.shipment.updateMany({
      where: { ...unsettledWhere, carrierId: carrier.id, id: { in: body.shipmentIds } },
      data: { settlementId: created.id },
    });
    if (updated.count !== body.shipmentIds.length) throw new HttpError(409, 'فيه شحنات اتسوّت قبل كده — حدّث الصفحة');
    await audit(tx, req.user, 'carrier.settle', `توريد ${body.amount} ج.م من ${carrier.name} عن ${updated.count} شحنة`);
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
