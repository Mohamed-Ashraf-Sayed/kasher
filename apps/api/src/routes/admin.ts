import { enqueueSync } from '../lib/stock.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { getSetting, setSetting } from '../lib/settings.js';
import { couponDiscount } from '../lib/pricing.js';
import { createBackup, listBackups } from '../services/backup.js';
import { postEntry } from '../lib/accounts.js';
import type { LoyaltySettings } from '../lib/settings.js';

/** Things every signed-in user needs. Mounted before any admin-only router. */
export const sharedRouter = Router();
sharedRouter.use(requireAuth);

sharedRouter.get('/settings/permissions', async (_req, res) => {
  res.json(await getSetting('permissions'));
});

sharedRouter.get('/settings/returns', async (_req, res) => {
  res.json(await getSetting('returns'));
});

sharedRouter.get('/settings/loyalty', async (_req, res) => {
  res.json(await getSetting('loyalty'));
});

/** Who can be named as the seller on an invoice. */
sharedRouter.get('/staff', async (_req, res) => {
  res.json(await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } }));
});

sharedRouter.get('/settings/messages', async (_req, res) => {
  res.json(await getSetting('messages'));
});

/** Cashier checks a coupon before charging. */
sharedRouter.post('/coupons/check', async (req, res) => {
  const body = z.object({ code: z.string().trim().min(1), subtotal: z.number().min(0) }).parse(req.body);
  const { coupon, amount } = await prisma.$transaction((tx) => couponDiscount(tx, body.code, body.subtotal));
  res.json({ code: coupon.code, amount });
});

/** Owner and manager screens, each path guarded by the capability it needs. */
export const adminRouter = Router();
adminRouter.use(requireAuth);
adminRouter.use(['/expenses', '/reports', '/audit'], requireCan('reports'));
adminRouter.use(['/coupons', '/backups'], requireCan('settings'));

adminRouter.put('/settings/permissions', requireCan('settings'), async (req, res) => {
  const body = z
    .object({
      cashierMaxDiscountPercent: z.number().min(0).max(100),
      cashierCanRefund: z.boolean(),
      cashierCanCancelOrders: z.boolean(),
    })
    .parse(req.body);
  await setSetting('permissions', body);
  await audit(prisma, req.user, 'settings.permissions', `تعديل صلاحيات الكاشير: أقصى خصم ${body.cashierMaxDiscountPercent}%`);
  res.json(body);
});

adminRouter.put('/settings/returns', requireCan('settings'), async (req, res) => {
  const body = z
    .object({
      exchangeDays: z.number().int().min(0).max(365),
      refundAllowed: z.boolean(),
      refundDays: z.number().int().min(0).max(365),
      discountedReturnable: z.boolean(),
    })
    .parse(req.body);
  await setSetting('returns', body);
  await audit(prisma, req.user, 'settings.returns', `تعديل شروط المرتجع: استبدال ${body.exchangeDays} يوم، ${body.refundAllowed ? `استرجاع ${body.refundDays} يوم` : 'من غير استرجاع فلوس'}`);
  res.json(body);
});

adminRouter.put('/settings/loyalty', requireCan('settings'), async (req, res) => {
  const sent = z
    .object({
      enabled: z.boolean(),
      /** Pounds spent to earn one point. */
      spendPerPoint: z.number().positive().max(100000),
      /** What one point is worth in pounds when spent. */
      pointValue: z.number().positive().max(1000),
      minRedeem: z.number().int().min(1).max(100000),
      maxRedeemPercent: z.number().min(1).max(100).optional(),
      welcomePoints: z.number().int().min(0).max(100000).optional(),
      tiers: z
        .array(z.object({ name: z.string().trim().min(1).max(30), minPoints: z.number().int().min(0).max(10_000_000), multiplier: z.number().min(1).max(10) }))
        .min(1)
        .max(6)
        .optional(),
    })
    .parse(req.body);
  // A caller that only knows the basic rules leaves the rest as it was.
  const body = { ...(await getSetting('loyalty')), ...Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) } as LoyaltySettings;
  body.tiers = body.tiers.map((tier) => ({ ...tier }));
  body.tiers.sort((one, other) => one.minPoints - other.minPoints);
  // The first level is where every customer starts.
  body.tiers[0].minPoints = 0;
  await setSetting('loyalty', body);
  res.json(body);
});

adminRouter.put('/settings/messages', requireCan('settings'), async (req, res) => {
  const body = z.object({ shipped: z.string().trim().min(5).max(600), delivered: z.string().trim().min(5).max(600) }).parse(req.body);
  await setSetting('messages', body);
  res.json(body);
});

const couponSchema = z.object({
  code: z.string().trim().min(3).max(30).regex(/^[A-Za-z0-9-]+$/, 'حروف إنجليزية وأرقام فقط'),
  type: z.enum(['PERCENT', 'AMOUNT']),
  value: z.number().positive(),
  minTotal: z.number().min(0).default(0),
  webAuto: z.boolean().default(false),
  maxUses: z.number().int().positive().nullish(),
  expiresAt: z.string().nullish(),
});

adminRouter.get('/coupons', async (_req, res) => {
  res.json(await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } }));
});

adminRouter.post('/coupons', async (req, res) => {
  const body = couponSchema.parse(req.body);
  if (body.type === 'PERCENT' && body.value > 100) throw new HttpError(400, 'النسبة لازم تكون 100 أو أقل');
  const coupon = await prisma.coupon.create({
    data: {
      code: body.code.toUpperCase(),
      type: body.type,
      value: body.value,
      minTotal: body.minTotal,
      webAuto: body.webAuto,
      maxUses: body.maxUses ?? null,
      // The coupon works through the whole of its last day.
      expiresAt: body.expiresAt ? new Date(`${body.expiresAt.slice(0, 10)}T23:59:59`) : null,
    },
  });
  // The same code works on the website too.
  await enqueueSync(prisma, 'PUSH_COUPON', coupon.id);
  await audit(prisma, req.user, 'coupon.create', `كوبون جديد ${coupon.code}`);
  res.status(201).json(coupon);
});

adminRouter.patch('/coupons/:id', async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const coupon = await prisma.coupon.update({ where: { id: String(req.params.id) }, data: { active } });
  await enqueueSync(prisma, 'PUSH_COUPON', coupon.id);
  res.json(coupon);
});

/* ---------- expenses ---------- */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeOf = (query: unknown) => {
  const { from, to } = z.object({ from: day, to: day }).parse(query);
  return { gte: new Date(`${from}T00:00:00`), lt: new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) };
};

adminRouter.get('/expenses', async (req, res) => {
  res.json(await prisma.expense.findMany({ where: { spentAt: rangeOf(req.query) }, orderBy: { spentAt: 'desc' } }));
});

adminRouter.post('/expenses', async (req, res) => {
  const body = z
    .object({
      category: z.string().trim().min(2).max(40),
      amount: z.number().positive(),
      note: z.string().trim().max(200).optional(),
      spentAt: day.optional(),
      /** The account the money came out of, when it was paid from the safe or the bank. */
      accountId: z.string().optional(),
    })
    .parse(req.body);
  const expense = await prisma.$transaction(async (tx) => {
    const created = await tx.expense.create({
      data: {
        category: body.category,
        amount: body.amount,
        note: body.note || null,
        spentAt: body.spentAt ? new Date(`${body.spentAt}T12:00:00`) : new Date(),
        accountId: body.accountId ?? null,
        userId: req.user!.id,
      },
    });
    if (body.accountId) {
      await postEntry(tx, { accountId: body.accountId, amount: -body.amount, kind: 'EXPENSE', note: `مصروف: ${body.category}${body.note ? ` — ${body.note}` : ''}`, refId: created.id, userId: req.user!.id });
    }
    return created;
  });
  res.status(201).json(expense);
});

adminRouter.delete('/expenses/:id', async (req, res) => {
  const expense = await prisma.expense.delete({ where: { id: String(req.params.id) } });
  // The money goes back to the account it was taken from.
  await prisma.accountEntry.deleteMany({ where: { refId: expense.id, kind: 'EXPENSE' } });
  await audit(prisma, req.user, 'expense.delete', `حذف مصروف ${expense.category} بقيمة ${Number(expense.amount)} ج.م`);
  res.status(204).end();
});

/* ---------- reports ---------- */

/** Profit and loss for a period. Days are the server's local calendar days. */
adminRouter.get('/reports/period', async (req, res) => {
  const range = rangeOf(req.query);
  const [sales, refunds, orders, expenses] = await Promise.all([
    prisma.sale.findMany({ where: { createdAt: range }, include: { items: true } }),
    prisma.saleReturn.aggregate({ where: { createdAt: range }, _sum: { amount: true } }),
    prisma.onlineOrder.findMany({
      where: { createdAt: range, status: { in: ['SHIPPED', 'DELIVERED', 'PARTIALLY_RETURNED', 'CLOSED'] } },
      include: { items: { include: { variant: { select: { product: { select: { costPrice: true } } } } } }, shipment: true },
    }),
    prisma.expense.findMany({ where: { spentAt: range } }),
  ]);
  const orderRefunds = await prisma.orderRefund.aggregate({ where: { createdAt: range }, _sum: { shippingCost: true, amount: true } });
  // Damaged and given-away pieces, at what they cost.
  const lost = await prisma.stockMovement.findMany({
    where: { createdAt: range, reason: { in: ['DAMAGE', 'GIFT'] } },
    select: { delta: true, reason: true, variant: { select: { product: { select: { costPrice: true } } } } },
  });
  const lossOf = (reason: string) => money(lost.filter((row) => row.reason === reason).reduce((sum, row) => sum - row.delta * Number(row.variant.product.costPrice ?? 0), 0));
  const writeOffs = { damage: lossOf('DAMAGE'), gift: lossOf('GIFT'), pieces: lost.reduce((sum, row) => sum - row.delta, 0) };

  let missingCost = 0;
  const storeRevenue = sales.reduce((sum, sale) => sum + Number(sale.total), 0) - Number(refunds._sum.amount ?? 0);
  const storeCost = sales.reduce(
    (sum, sale) =>
      sum +
      sale.items.reduce((inner, item) => {
        if (item.unitCost === null) missingCost++;
        return inner + Number(item.unitCost ?? 0) * (item.quantity - item.returnedQty);
      }, 0),
    0,
  );
  const kept = (item: { quantity: number; returnedQty: number }) => item.quantity - item.returnedQty;
  const onlineRevenue = orders.reduce((sum, order) => sum + order.items.reduce((inner, item) => inner + Number(item.unitPrice) * kept(item), 0), 0);
  const onlineCost = orders.reduce(
    (sum, order) =>
      sum +
      order.items.reduce((inner, item) => {
        const cost = item.variant?.product.costPrice ?? null;
        if (cost === null) missingCost++;
        return inner + Number(cost ?? 0) * kept(item);
      }, 0),
    0,
  );
  // What customers paid for delivery, minus what the carriers charged.
  const shippingIncome = orders.reduce((sum, order) => sum + Number(order.shippingFee), 0);
  const shippingCost = orders.reduce((sum, order) => sum + Number(order.shipment?.fee ?? 0), 0) + Number(orderRefunds._sum.shippingCost ?? 0);
  const expenseTotal = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);

  const byCategory = new Map<string, number>();
  for (const expense of expenses) byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0) + Number(expense.amount));

  const days: { date: string; store: number; online: number }[] = [];
  for (let start = range.gte.getTime(); start < range.lt.getTime(); start += 86_400_000) {
    const inDay = (date: Date) => date.getTime() >= start && date.getTime() < start + 86_400_000;
    days.push({
      date: new Date(start).toISOString(),
      store: money(sales.filter((sale) => inDay(sale.createdAt)).reduce((sum, sale) => sum + Number(sale.total), 0)),
      online: money(orders.filter((order) => inDay(order.createdAt)).reduce((sum, order) => sum + Number(order.subtotal), 0)),
    });
  }

  const grossProfit = storeRevenue - storeCost + onlineRevenue - onlineCost;
  res.json({
    store: { revenue: money(storeRevenue), cost: money(storeCost), invoices: sales.length },
    online: { revenue: money(onlineRevenue), cost: money(onlineCost), orders: orders.length },
    shipping: { income: money(shippingIncome), cost: money(shippingCost) },
    expenses: { total: money(expenseTotal), byCategory: [...byCategory.entries()].map(([category, total]) => ({ category, total: money(total) })).sort((a, b) => b.total - a.total) },
    grossProfit: money(grossProfit),
    writeOffs,
    netProfit: money(grossProfit + shippingIncome - shippingCost - expenseTotal - writeOffs.damage - writeOffs.gift),
    missingCost,
    // VAT inside the shop's sales, and money handed back on online returns in the period.
    vat: money(sales.reduce((sum, sale) => sum + Number(sale.vat), 0)),
    onlineRefunds: money(Number(orderRefunds._sum.amount ?? 0)),
    days: days.slice(-92),
  });
});

/** What is selling and what is sitting: by size, by colour, and the slowest stock. */
adminRouter.get('/reports/stock', async (req, res) => {
  const days = Math.min(365, Math.max(7, Number(req.query.days) || 60));
  const since = new Date(Date.now() - days * 86_400_000);
  const [variants, storeItems, onlineItems] = await Promise.all([
    prisma.variant.findMany({ where: { product: { active: true } }, include: { product: { select: { name: true, modelCode: true, costPrice: true, price: true } } } }),
    prisma.saleItem.findMany({ where: { sale: { createdAt: { gte: since } } }, select: { variantId: true, quantity: true, returnedQty: true } }),
    prisma.onlineOrderItem.findMany({
      where: { order: { createdAt: { gte: since }, status: { not: 'CANCELLED' } }, variantId: { not: null } },
      select: { variantId: true, quantity: true, returnedQty: true },
    }),
  ]);
  const sold = new Map<string, number>();
  for (const item of [...storeItems, ...onlineItems]) {
    if (item.variantId) sold.set(item.variantId, (sold.get(item.variantId) ?? 0) + item.quantity - item.returnedQty);
  }

  const group = (key: 'size' | 'color') => {
    const map = new Map<string, { sold: number; stock: number }>();
    for (const variant of variants) {
      const entry = map.get(variant[key]) ?? { sold: 0, stock: 0 };
      entry.sold += sold.get(variant.id) ?? 0;
      entry.stock += Math.max(0, variant.quantity);
      map.set(variant[key], entry);
    }
    return [...map.entries()].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.sold - a.sold);
  };

  // Slow stock per model: pieces on the shelf that did not sell at all in the period.
  const models = new Map<string, { name: string; modelCode: string; stock: number; sold: number; value: number }>();
  for (const variant of variants) {
    const entry = models.get(variant.productId) ?? { name: variant.product.name, modelCode: variant.product.modelCode, stock: 0, sold: 0, value: 0 };
    const stock = Math.max(0, variant.quantity);
    entry.stock += stock;
    entry.sold += sold.get(variant.id) ?? 0;
    entry.value += stock * Number(variant.product.costPrice ?? variant.product.price);
    models.set(variant.productId, entry);
  }
  const slow = [...models.values()]
    .filter((model) => model.stock > 0)
    .map((model) => ({ ...model, value: money(model.value) }))
    .sort((a, b) => a.sold / a.stock - b.sold / b.stock || b.value - a.value)
    .slice(0, 12);

  res.json({ days, bySize: group('size'), byColor: group('color'), slow });
});

/* ---------- audit log and backups ---------- */

adminRouter.get('/audit', async (_req, res) => {
  res.json(await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 150 }));
});

adminRouter.get('/backups', async (_req, res) => {
  res.json(await listBackups());
});

adminRouter.post('/backups', async (req, res) => {
  try {
    const backup = await createBackup();
    await audit(prisma, req.user, 'backup.create', `نسخة احتياطية ${backup.name}`);
    res.status(201).json(backup);
  } catch (error) {
    console.error(error);
    throw new HttpError(500, 'النسخة الاحتياطية فشلت — اتأكد إن pg_dump متسطّب على السيرفر');
  }
});
