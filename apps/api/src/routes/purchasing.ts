import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';
import { postEntry } from '../lib/accounts.js';
import { supplierStatement } from '../lib/ledger.js';
import { openShift } from '../services/shifts.js';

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
      const openingBalance = Number(supplier.openingBalance);
      return { ...supplier, openingBalance, invoices: purchases.length, bought: money(bought), balance: money(openingBalance + bought - sentBack - paid) };
    }),
  );
});

const supplierSchema = z.object({
  name: z.string().trim().min(2),
  phone: z.string().trim().nullish(),
  notes: z.string().trim().nullish(),
  /** What the shop already owed this supplier when they were added. */
  openingBalance: z.number().optional(),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

purchasingRouter.post('/suppliers', async (req, res) => {
  const body = supplierSchema.parse(req.body);
  res.status(201).json(
    await prisma.supplier.create({ data: { name: body.name, phone: body.phone || null, notes: body.notes || null, openingBalance: body.openingBalance ?? 0 } }),
  );
});

purchasingRouter.patch('/suppliers/:id', async (req, res) => {
  const body = supplierSchema.parse(req.body);
  const before = await prisma.supplier.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw notFound('المورد');
  const supplier = await prisma.supplier.update({
    where: { id: before.id },
    data: { name: body.name, phone: body.phone || null, notes: body.notes || null, openingBalance: body.openingBalance },
  });
  if (body.openingBalance !== undefined && body.openingBalance !== Number(before.openingBalance)) {
    await audit(prisma, req.user, 'supplier.opening', `الرصيد الافتتاحي للمورد ${supplier.name} اتغيّر من ${Number(before.openingBalance)} إلى ${body.openingBalance} ج.م`);
  }
  res.json(supplier);
});

/** Where the money for a supplier comes from: an account, the open till, or neither (paid outside the system). */
const source = { accountId: z.string().optional(), fromDrawer: z.boolean().optional() };

/** Take money for a supplier out of the chosen place. */
async function payOut(tx: Parameters<typeof postEntry>[0], input: { accountId?: string; fromDrawer?: boolean; amount: number; note: string; refId: string; userId: string; kind: string }) {
  if (input.amount <= 0) return;
  if (input.accountId) {
    await postEntry(tx, { accountId: input.accountId, amount: -input.amount, kind: input.kind, note: input.note, refId: input.refId, userId: input.userId });
  } else if (input.fromDrawer) {
    const shift = await openShift(tx, input.userId);
    if (!shift) throw new HttpError(409, 'افتح الوردية الأول عشان تدفع من الدرج');
    await tx.cashMovement.create({ data: { shiftId: shift.id, amount: -input.amount, reason: input.note } });
  }
}

/** Pay a supplier against what is owed. */
purchasingRouter.post('/suppliers/:id/payments', async (req, res) => {
  const body = z
    .object({ amount: z.number().positive(), note: z.string().trim().max(200).optional(), paidAt: day.optional(), ...source })
    .parse(req.body);
  const payment = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: String(req.params.id) } });
    if (!supplier) throw notFound('المورد');
    const created = await tx.supplierPayment.create({
      data: {
        supplierId: supplier.id,
        amount: body.amount,
        note: body.note || null,
        accountId: body.accountId ?? null,
        paidAt: body.paidAt ? new Date(`${body.paidAt}T12:00:00`) : new Date(),
      },
    });
    await payOut(tx, { ...body, note: `سداد للمورد ${supplier.name}`, refId: created.id, userId: req.user!.id, kind: 'SUPPLIER_PAYMENT' });
    await audit(tx, req.user, 'supplier.payment', `سداد ${body.amount} ج.م للمورد ${supplier.name}`);
    return created;
  });
  res.status(201).json(payment);
});

/** Statement of account: every invoice, return and payment in a period, with the balance after each. */
purchasingRouter.get('/suppliers/:id/statement', async (req, res) => {
  const { from, to } = z.object({ from: day.optional(), to: day.optional() }).parse(req.query);
  const supplier = await prisma.supplier.findUnique({ where: { id: String(req.params.id) } });
  if (!supplier) throw notFound('المورد');
  res.json(
    await supplierStatement(
      prisma,
      supplier.id,
      from ? new Date(`${from}T00:00:00`) : undefined,
      to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) : undefined,
    ),
  );
});

purchasingRouter.get('/purchases', async (req, res) => {
  const supplierId = req.query.supplierId ? String(req.query.supplierId) : undefined;
  const purchases = await prisma.purchase.findMany({
    where: { supplierId },
    include: {
      supplier: { select: { name: true } },
      items: { include: { variant: { select: { sku: true, barcode: true, color: true, colorHex: true, size: true, price: true, product: { select: { name: true, modelCode: true, price: true, salePrice: true } } } } } },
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
      ...source,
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
    await payOut(tx, { accountId: body.accountId, fromDrawer: body.fromDrawer, amount: body.paid, note: `فاتورة شراء رقم ${created.seq} من ${supplier.name}`, refId: created.id, userId: req.user!.id, kind: 'PURCHASE' });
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
    await tx.purchaseReturn.create({ data: { purchaseId: existing.id, amount: money(value) } });
    return tx.purchase.update({ where: { id: existing.id }, data: { returned: { increment: money(value) } } });
  });
  res.json(purchase);
});
