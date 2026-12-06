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

interface AgedInvoice {
  id: string | null;
  seq: number | null;
  invoiceNo: string | null;
  date: Date;
  dueDate: Date;
  total: number;
  returned: number;
  paid: number;
  remaining: number;
  overdueDays: number;
}

type SupplierMoney = {
  openingBalance: unknown;
  termDays: number;
  createdAt: Date;
  purchases: { id: string; seq: number; invoiceNo: string | null; total: unknown; paid: unknown; returned: unknown; createdAt: Date }[];
  payments: { amount: unknown }[];
};

/**
 * What is still owed on each invoice. Money paid with an invoice settles that invoice; payments made
 * afterwards settle the oldest debt first, starting with the balance brought in when the system started.
 */
export function ageSupplier(supplier: SupplierMoney, now = new Date()) {
  const opening = Number(supplier.openingBalance);
  let pool = supplier.payments.reduce((sum, payment) => sum + Number(payment.amount), 0) + Math.max(0, -opening);
  const due = (date: Date) => new Date(date.getTime() + supplier.termDays * 86_400_000);
  const debts: AgedInvoice[] = [];
  if (opening > 0) debts.push({ id: null, seq: null, invoiceNo: null, date: supplier.createdAt, dueDate: supplier.createdAt, total: opening, returned: 0, paid: 0, remaining: opening, overdueDays: 0 });
  for (const purchase of [...supplier.purchases].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const total = Number(purchase.total);
    const returned = Number(purchase.returned);
    const paid = Number(purchase.paid);
    debts.push({ id: purchase.id, seq: purchase.seq, invoiceNo: purchase.invoiceNo, date: purchase.createdAt, dueDate: due(purchase.createdAt), total, returned, paid, remaining: money(total - returned - paid), overdueDays: 0 });
  }
  // An invoice returned or paid beyond its value leaves credit for the others.
  for (const debt of debts) if (debt.remaining < 0) (pool -= debt.remaining), (debt.remaining = 0);
  for (const debt of debts) {
    const part = Math.min(pool, debt.remaining);
    debt.paid = money(debt.paid + part);
    debt.remaining = money(debt.remaining - part);
    pool = money(pool - part);
    debt.overdueDays = debt.remaining > 0 ? Math.max(0, Math.floor((now.getTime() - debt.dueDate.getTime()) / 86_400_000)) : 0;
  }
  const aging = { notDue: 0, d30: 0, d60: 0, older: 0 };
  for (const debt of debts) if (debt.remaining > 0) aging[debt.overdueDays === 0 ? 'notDue' : debt.overdueDays <= 30 ? 'd30' : debt.overdueDays <= 60 ? 'd60' : 'older'] += debt.remaining;
  const owed = money(debts.reduce((sum, debt) => sum + debt.remaining, 0));
  return {
    invoices: debts,
    // Negative when the shop has paid more than it owes.
    balance: money(owed - pool),
    overdue: money(aging.d30 + aging.d60 + aging.older),
    aging: { notDue: money(aging.notDue), d30: money(aging.d30), d60: money(aging.d60), older: money(aging.older) },
  };
}

const moneyInclude = {
  purchases: { select: { id: true, seq: true, invoiceNo: true, total: true, paid: true, returned: true, createdAt: true } },
  payments: { select: { amount: true, paidAt: true } },
} as const;

purchasingRouter.get('/suppliers', async (_req, res) => {
  const suppliers = await prisma.supplier.findMany({ include: moneyInclude, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
  res.json(
    suppliers.map(({ purchases, payments, ...supplier }) => {
      const aged = ageSupplier({ ...supplier, purchases, payments });
      const last = (dates: Date[]) => (dates.length ? new Date(Math.max(...dates.map((date) => date.getTime()))) : null);
      return {
        ...supplier,
        openingBalance: Number(supplier.openingBalance),
        creditLimit: supplier.creditLimit === null ? null : Number(supplier.creditLimit),
        invoices: purchases.length,
        bought: money(purchases.reduce((sum, purchase) => sum + Number(purchase.total), 0)),
        balance: aged.balance,
        overdue: aged.overdue,
        lastPurchaseAt: last(purchases.map((purchase) => purchase.createdAt)),
        lastPaymentAt: last(payments.map((payment) => payment.paidAt)),
      };
    }),
  );
});

/** Everything about one supplier's account: what is owed per invoice, how old it is, and what was paid. */
purchasingRouter.get('/suppliers/:id/account', async (req, res) => {
  const supplier = await prisma.supplier.findUnique({
    where: { id: String(req.params.id) },
    include: { ...moneyInclude, payments: { orderBy: { paidAt: 'desc' } } },
  });
  if (!supplier) throw notFound('المورد');
  const aged = ageSupplier(supplier);
  const items = await prisma.purchaseItem.findMany({
    where: { purchase: { supplierId: supplier.id } },
    select: { quantity: true, returnedQty: true, unitCost: true, variant: { select: { product: { select: { id: true, name: true, modelCode: true } } } } },
  });
  const models = new Map<string, { name: string; modelCode: string; pieces: number; value: number }>();
  for (const item of items) {
    const product = item.variant.product;
    const row = models.get(product.id) ?? { name: product.name, modelCode: product.modelCode, pieces: 0, value: 0 };
    row.pieces += item.quantity - item.returnedQty;
    row.value = money(row.value + (item.quantity - item.returnedQty) * Number(item.unitCost));
    models.set(product.id, row);
  }
  const months: { month: string; bought: number; paid: number }[] = [];
  const today = new Date();
  for (let back = 5; back >= 0; back--) {
    const start = new Date(today.getFullYear(), today.getMonth() - back, 1);
    const end = new Date(today.getFullYear(), today.getMonth() - back + 1, 1);
    const within = (date: Date) => date >= start && date < end;
    months.push({
      month: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
      bought: money(supplier.purchases.filter((purchase) => within(purchase.createdAt)).reduce((sum, purchase) => sum + Number(purchase.total) - Number(purchase.returned), 0)),
      paid: money(
        supplier.purchases.filter((purchase) => within(purchase.createdAt)).reduce((sum, purchase) => sum + Number(purchase.paid), 0) +
          supplier.payments.filter((payment) => within(payment.paidAt) && payment.method !== 'DISCOUNT').reduce((sum, payment) => sum + Number(payment.amount), 0),
      ),
    });
  }
  const { purchases, payments, ...details } = supplier;
  res.json({
    supplier: { ...details, openingBalance: Number(details.openingBalance), creditLimit: details.creditLimit === null ? null : Number(details.creditLimit) },
    balance: aged.balance,
    overdue: aged.overdue,
    aging: aged.aging,
    invoices: aged.invoices.filter((invoice) => invoice.remaining > 0 || invoice.id).reverse().slice(0, 80),
    payments: payments.slice(0, 80).map((payment) => ({ id: payment.id, seq: payment.seq, amount: Number(payment.amount), method: payment.method, reference: payment.reference, note: payment.note, paidAt: payment.paidAt })),
    bought: money(purchases.reduce((sum, purchase) => sum + Number(purchase.total) - Number(purchase.returned), 0)),
    topModels: [...models.values()].sort((a, b) => b.value - a.value).slice(0, 6),
    months,
  });
});

const supplierSchema = z.object({
  name: z.string().trim().min(2),
  phone: z.string().trim().nullish(),
  notes: z.string().trim().nullish(),
  /** What the shop already owed this supplier when they were added. */
  openingBalance: z.number().optional(),
  contact: z.string().trim().max(60).nullish(),
  address: z.string().trim().max(160).nullish(),
  taxNumber: z.string().trim().max(40).nullish(),
  category: z.string().trim().max(40).nullish(),
  termDays: z.number().int().min(0).max(365).optional(),
  creditLimit: z.number().min(0).nullish(),
  active: z.boolean().optional(),
});

/** Details a screen did not send stay as they were. */
const extras = (body: z.infer<typeof supplierSchema>) => ({
  contact: body.contact === undefined ? undefined : body.contact || null,
  address: body.address === undefined ? undefined : body.address || null,
  taxNumber: body.taxNumber === undefined ? undefined : body.taxNumber || null,
  category: body.category === undefined ? undefined : body.category || null,
  termDays: body.termDays,
  creditLimit: body.creditLimit,
  active: body.active,
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

purchasingRouter.post('/suppliers', async (req, res) => {
  const body = supplierSchema.parse(req.body);
  res.status(201).json(
    await prisma.supplier.create({ data: { name: body.name, phone: body.phone || null, notes: body.notes || null, openingBalance: body.openingBalance ?? 0, ...extras(body) } }),
  );
});

purchasingRouter.patch('/suppliers/:id', async (req, res) => {
  const body = supplierSchema.parse(req.body);
  const before = await prisma.supplier.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw notFound('المورد');
  const supplier = await prisma.supplier.update({
    where: { id: before.id },
    data: { name: body.name, phone: body.phone || null, notes: body.notes || null, openingBalance: body.openingBalance, ...extras(body) },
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
    .object({
      amount: z.number().positive(),
      note: z.string().trim().max(200).optional(),
      paidAt: day.optional(),
      method: z.enum(['CASH', 'TRANSFER', 'CHEQUE', 'DISCOUNT']).default('CASH'),
      reference: z.string().trim().max(60).optional(),
      ...source,
    })
    .parse(req.body);
  const payment = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: String(req.params.id) } });
    if (!supplier) throw notFound('المورد');
    const created = await tx.supplierPayment.create({
      data: {
        supplierId: supplier.id,
        amount: body.amount,
        note: body.note || null,
        method: body.method,
        reference: body.reference || null,
        accountId: body.method === 'DISCOUNT' ? null : (body.accountId ?? null),
        paidAt: body.paidAt ? new Date(`${body.paidAt}T12:00:00`) : new Date(),
      },
    });
    // A discount the supplier allowed lowers what is owed without any money leaving.
    if (body.method !== 'DISCOUNT') await payOut(tx, { ...body, note: `سداد للمورد ${supplier.name}`, refId: created.id, userId: req.user!.id, kind: 'SUPPLIER_PAYMENT' });
    await audit(tx, req.user, 'supplier.payment', `${body.method === 'DISCOUNT' ? 'خصم مكتسب' : 'سداد'} ${body.amount} ج.م ${body.method === 'DISCOUNT' ? 'من' : 'لـ'}المورد ${supplier.name} — سند رقم ${created.seq}`);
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
