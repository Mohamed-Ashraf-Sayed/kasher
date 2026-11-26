import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';

/** Counting the whole shop with the scanner. Stock only changes when the count is applied. */
export const stocktakeRouter = Router();
stocktakeRouter.use(requireAuth);
stocktakeRouter.use('/stocktakes', requireCan('catalog'));

async function openStocktake(id: string) {
  const stocktake = await prisma.stocktake.findUnique({ where: { id } });
  if (!stocktake) throw notFound('الجرد');
  if (stocktake.status !== 'OPEN') throw new HttpError(409, 'الجرد ده اتقفل');
  return stocktake;
}

stocktakeRouter.get('/stocktakes', async (_req, res) => {
  const stocktakes = await prisma.stocktake.findMany({ orderBy: { createdAt: 'desc' }, take: 20, include: { _count: { select: { counts: true } } } });
  res.json(stocktakes);
});

stocktakeRouter.post('/stocktakes', async (req, res) => {
  const { note } = z.object({ note: z.string().trim().max(120).optional() }).parse(req.body ?? {});
  if (await prisma.stocktake.findFirst({ where: { status: 'OPEN' } })) throw new HttpError(409, 'فيه جرد مفتوح بالفعل — كمّله أو الغيه الأول');
  res.status(201).json(await prisma.stocktake.create({ data: { userId: req.user!.id, note: note || null } }));
});

/** Every piece in the shop with what the system expects and what has been counted so far. */
stocktakeRouter.get('/stocktakes/:id', async (req, res) => {
  const stocktake = await prisma.stocktake.findUnique({ where: { id: String(req.params.id) }, include: { counts: true } });
  if (!stocktake) throw notFound('الجرد');
  const variants = await prisma.variant.findMany({
    where: { product: { active: true } },
    include: { product: { select: { name: true, modelCode: true } } },
    orderBy: [{ product: { modelCode: 'asc' } }, { color: 'asc' }, { createdAt: 'asc' }],
  });
  const counted = new Map(stocktake.counts.map((count) => [count.variantId, count.counted]));
  res.json({
    id: stocktake.id,
    seq: stocktake.seq,
    status: stocktake.status,
    note: stocktake.note,
    createdAt: stocktake.createdAt,
    lines: variants.map((variant) => ({
      variantId: variant.id,
      name: variant.product.name,
      modelCode: variant.product.modelCode,
      color: variant.color,
      colorHex: variant.colorHex,
      size: variant.size,
      barcode: variant.barcode,
      system: variant.quantity,
      counted: counted.get(variant.id) ?? null,
    })),
  });
});

/** One beep of the scanner: add to that piece's count. */
stocktakeRouter.post('/stocktakes/:id/scan', async (req, res) => {
  const body = z.object({ code: z.string().trim().min(1), quantity: z.number().int().default(1) }).parse(req.body);
  const stocktake = await openStocktake(String(req.params.id));
  const variant = await prisma.variant.findFirst({
    where: { OR: [{ barcode: body.code }, { sku: { equals: body.code, mode: 'insensitive' } }] },
    include: { product: { select: { name: true } } },
  });
  if (!variant) throw new HttpError(404, `الكود ${body.code} مش متسجّل على أي قطعة`);
  const count = await prisma.stocktakeCount.upsert({
    where: { stocktakeId_variantId: { stocktakeId: stocktake.id, variantId: variant.id } },
    create: { stocktakeId: stocktake.id, variantId: variant.id, counted: Math.max(0, body.quantity) },
    update: { counted: { increment: body.quantity } },
  });
  res.json({ variantId: variant.id, name: variant.product.name, color: variant.color, size: variant.size, counted: Math.max(0, count.counted), system: variant.quantity });
});

/** Type a count by hand (a pile counted without scanning each piece). */
stocktakeRouter.put('/stocktakes/:id/counts', async (req, res) => {
  const body = z.object({ variantId: z.string(), counted: z.number().int().min(0).nullable() }).parse(req.body);
  const stocktake = await openStocktake(String(req.params.id));
  const key = { stocktakeId_variantId: { stocktakeId: stocktake.id, variantId: body.variantId } };
  if (body.counted === null) await prisma.stocktakeCount.deleteMany({ where: { stocktakeId: stocktake.id, variantId: body.variantId } });
  else await prisma.stocktakeCount.upsert({ where: key, create: { stocktakeId: stocktake.id, variantId: body.variantId, counted: body.counted }, update: { counted: body.counted } });
  res.json({ ok: true });
});

/**
 * Make the shelves the truth: every counted piece is set to its count.
 * With `zeroUncounted`, pieces nobody scanned are treated as missing and set to zero.
 */
stocktakeRouter.post('/stocktakes/:id/apply', async (req, res) => {
  const { zeroUncounted } = z.object({ zeroUncounted: z.boolean().default(false) }).parse(req.body ?? {});
  const stocktake = await openStocktake(String(req.params.id));

  const summary = await prisma.$transaction(
    async (tx) => {
      const counts = await tx.stocktakeCount.findMany({ where: { stocktakeId: stocktake.id } });
      const counted = new Map(counts.map((count) => [count.variantId, Math.max(0, count.counted)]));
      const variants = await tx.variant.findMany({ where: { product: { active: true } } });
      let changed = 0;
      let shortage = 0;
      let surplus = 0;
      for (const variant of variants) {
        const target = counted.get(variant.id) ?? (zeroUncounted ? 0 : null);
        if (target === null || target === variant.quantity) continue;
        const delta = target - variant.quantity;
        await moveStock(tx, { variantId: variant.id, delta, reason: 'ADJUSTMENT', note: `جرد رقم ${stocktake.seq}`, refId: stocktake.id, userId: req.user!.id, allowNegative: true });
        changed++;
        if (delta < 0) shortage -= delta;
        else surplus += delta;
      }
      await tx.stocktake.update({ where: { id: stocktake.id }, data: { status: 'APPLIED', appliedAt: new Date() } });
      await audit(tx, req.user, 'stocktake.apply', `اعتماد جرد رقم ${stocktake.seq}: ${changed} قطعة اتعدّلت، عجز ${shortage}، زيادة ${surplus}`);
      return { changed, shortage, surplus };
    },
    { timeout: 60_000 },
  );
  res.json(summary);
});

stocktakeRouter.post('/stocktakes/:id/cancel', async (req, res) => {
  const stocktake = await openStocktake(String(req.params.id));
  res.json(await prisma.stocktake.update({ where: { id: stocktake.id }, data: { status: 'CANCELLED' } }));
});
