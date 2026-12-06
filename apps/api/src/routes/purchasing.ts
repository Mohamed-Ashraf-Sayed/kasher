import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';

/** Suppliers and the invoices stock arrives on. Admin only: it is all cost data. */
export const purchasingRouter = Router();
purchasingRouter.use(requireAuth);
purchasingRouter.use(['/suppliers', '/purchases'], requireCan('purchasing'));

purchasingRouter.get('/suppliers', async (_req, res) => {
  const suppliers = await prisma.supplier.findMany({
    include: { purchases: { select: { total: true, paid: true, returned: true } }, payments: { select: { amount: true } } },
    orderBy: { name: 'asc' },
  });
  res.json(
    suppliers.map(({ purchases, payments, ...supplier }) => {
      const bought = purchases.reduce((sum, purchase) => sum + Number(purchase.total), 0);
      const sentBack = purchases.reduce((sum, purchase) => sum + Number(purchase.returned), 0);
      const paid = purchases.reduce((sum, purchase) => sum + Number(purchase.paid), 0) + payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
      return { ...supplier, invoices: purchases.length, bought: money(bought), balance: money(bought - sentBack - paid) };
    }),
  );
});

const supplierSchema = z.object({ name: z.string().trim().min(2), phone: z.string().trim().nullish(), notes: z.string().trim().nullish() });

purchasingRouter.post('/suppliers', async (req, res) => {
  const body = supplierSchema.parse(req.body);
  res.status(201).json(await prisma.supplier.create({ data: { name: body.name, phone: body.phone || null, notes: body.notes || null } }));
});

purchasingRouter.patch('/suppliers/:id', async (req, res) => {
  const body = supplierSchema.parse(req.body);
  res.json(
    await prisma.supplier.update({ where: { id: String(req.params.id) }, data: { name: body.name, phone: body.phone || null, notes: body.notes || null } }),
  );
});

/** Pay a supplier against what is owed. */
purchasingRouter.post('/suppliers/:id/payments', async (req, res) => {
  const body = z.object({ amount: z.number().positive(), note: z.string().trim().max(200).optional() }).parse(req.body);
  const supplier = await prisma.supplier.findUnique({ where: { id: String(req.params.id) } });
  if (!supplier) throw notFound('المورد');
  const payment = await prisma.supplierPayment.create({ data: { supplierId: supplier.id, amount: body.amount, note: body.note || null } });
  await audit(prisma, req.user, 'supplier.payment', `سداد ${body.amount} ج.م للمورد ${supplier.name}`);
  res.status(201).json(payment);
});

purchasingRouter.get('/purchases', async (req, res) => {
  const supplierId = req.query.supplierId ? String(req.query.supplierId) : undefined;
  const purchases = await prisma.purchase.findMany({
    where: { supplierId },
    include: {
      supplier: { select: { name: true } },
      items: { include: { variant: { select: { sku: true, barcode: true, color: true, colorHex: true, size: true, price: true, product: { select: { name: true, modelCode: true, price: true } } } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  res.json(purchases);
});

/**
 * Receive a supplier invoice: stock goes up, and each model's cost becomes the
 * weighted average of what was already on the shelf and what just arrived.
 */
purchasingRouter.post('/purchases', async (req, res) => {
  const body = z
    .object({
      supplierId: z.string(),
      invoiceNo: z.string().trim().max(60).optional(),
      paid: z.number().min(0).default(0),
      items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().positive(), unitCost: z.number().min(0) })).min(1),
    })
    .parse(req.body);

  const purchase = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: body.supplierId } });
    if (!supplier) throw notFound('المورد');
    const total = money(body.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0));
    if (body.paid > total) throw new HttpError(400, 'المدفوع أكبر من إجمالي الفاتورة');

    const variants = await tx.variant.findMany({ where: { id: { in: body.items.map((item) => item.variantId) } } });
    if (variants.length !== new Set(body.items.map((item) => item.variantId)).size) throw notFound('صنف في فاتورة الشراء');

    // Average cost per model, using the stock on hand before this invoice.
    const productIds = [...new Set(variants.map((variant) => variant.productId))];
    for (const productId of productIds) {
      const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, include: { variants: { select: { quantity: true } } } });
      const onHand = product.variants.reduce((sum, variant) => sum + Math.max(0, variant.quantity), 0);
      const arriving = body.items.filter((item) => variants.find((variant) => variant.id === item.variantId)?.productId === productId);
      const arrivingQty = arriving.reduce((sum, item) => sum + item.quantity, 0);
      const arrivingCost = arriving.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
      const oldCost = product.costPrice === null ? arrivingCost / arrivingQty : Number(product.costPrice);
      await tx.product.update({
        where: { id: productId },
        data: { costPrice: money((onHand * oldCost + arrivingCost) / (onHand + arrivingQty)) },
      });
    }

    const created = await tx.purchase.create({
      data: {
        supplierId: supplier.id,
        invoiceNo: body.invoiceNo || null,
        total,
        paid: body.paid,
        userId: req.user!.id,
        items: { create: body.items },
      },
    });
    for (const item of body.items) {
      await moveStock(tx, { variantId: item.variantId, delta: item.quantity, reason: 'PURCHASE', refId: created.id, userId: req.user!.id });
    }
    await audit(tx, req.user, 'purchase.create', `فاتورة شراء رقم ${created.seq} من ${supplier.name} بقيمة ${total} ج.م`);
    return created;
  });
  res.status(201).json(purchase);
});

/** Send pieces back to the supplier: they leave the shelf and come off what is owed. */
purchasingRouter.post('/purchases/:id/return', async (req, res) => {
  const { items } = z
    .object({ items: z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() })).min(1) })
    .parse(req.body);

  const purchase = await prisma.$transaction(async (tx) => {
    const existing = await tx.purchase.findUnique({ where: { id: String(req.params.id) }, include: { items: true, supplier: true } });
    if (!existing) throw notFound('فاتورة الشراء');
    let value = 0;
    for (const entry of items) {
      const item = existing.items.find((line) => line.id === entry.itemId);
      if (!item) throw notFound('الصنف');
      if (entry.quantity > item.quantity - item.returnedQty) throw new HttpError(400, 'الكمية المرتجعة أكبر من اللي في الفاتورة');
      value += entry.quantity * Number(item.unitCost);
      await tx.purchaseItem.update({ where: { id: item.id }, data: { returnedQty: { increment: entry.quantity } } });
      await moveStock(tx, { variantId: item.variantId, delta: -entry.quantity, reason: 'PURCHASE_RETURN', refId: existing.id, userId: req.user!.id });
    }
    await audit(tx, req.user, 'purchase.return', `مرتجع للمورد ${existing.supplier.name} بقيمة ${money(value)} ج.م من فاتورة شراء رقم ${existing.seq}`);
    return tx.purchase.update({ where: { id: existing.id }, data: { returned: { increment: money(value) } } });
  });
  res.json(purchase);
});
