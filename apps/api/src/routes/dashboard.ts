import { Router } from 'express';
import { prisma } from '../db.js';
import { can, requireAuth } from '../lib/auth.js';
import { money } from '../lib/http.js';
import { getSetting } from '../lib/settings.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

const DAY = 24 * 60 * 60 * 1000;
const DAYS = 14;

/** Everything the home screen shows, in one request. */
dashboardRouter.get('/dashboard', async (req, res) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const from = new Date(startOfToday.getTime() - (DAYS - 1) * DAY);
  const weekAgo = new Date(startOfToday.getTime() - 6 * DAY);
  const { lowStockThreshold } = await getSetting('store');
  const liveOrder = { in: ['NEW', 'PREPARING', 'SHIPPED', 'DELIVERED', 'PARTIALLY_RETURNED', 'CLOSED'] as const };

  const [sales, orders, statuses, endingSoon, lowStock, lowStockCount, pieces, recentSales, weekItems] = await Promise.all([
    prisma.sale.findMany({ where: { createdAt: { gte: from } }, select: { total: true, createdAt: true, paymentMethod: true } }),
    prisma.onlineOrder.findMany({ where: { createdAt: { gte: from }, status: { in: [...liveOrder.in] } }, select: { subtotal: true, createdAt: true } }),
    prisma.onlineOrder.groupBy({ by: ['status'], _count: true }),
    prisma.onlineOrder.findMany({
      where: { status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] } },
      orderBy: { returnDeadline: 'asc' },
      select: { id: true, seq: true, customerName: true, total: true, deliveredAt: true, returnDeadline: true, items: { select: { quantity: true } } },
      take: 5,
    }),
    prisma.variant.findMany({
      where: { quantity: { lte: lowStockThreshold }, product: { active: true } },
      include: { product: { select: { name: true, modelCode: true } } },
      orderBy: { quantity: 'asc' },
      take: 6,
    }),
    prisma.variant.count({ where: { quantity: { lte: lowStockThreshold }, product: { active: true } } }),
    prisma.variant.aggregate({ where: { product: { active: true }, quantity: { gt: 0 } }, _sum: { quantity: true } }),
    prisma.sale.findMany({
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { id: true, seq: true, total: true, paymentMethod: true, createdAt: true, customerName: true, cashier: { select: { name: true } }, items: { select: { quantity: true, name: true } } },
    }),
    prisma.saleItem.findMany({ where: { sale: { createdAt: { gte: weekAgo } } }, select: { name: true, quantity: true, returnedQty: true, unitPrice: true } }),
  ]);

  const series = Array.from({ length: DAYS }, (_, index) => {
    const start = from.getTime() + index * DAY;
    const inDay = (date: Date) => date.getTime() >= start && date.getTime() < start + DAY;
    return {
      date: new Date(start).toISOString(),
      store: money(sales.filter((sale) => inDay(sale.createdAt)).reduce((sum, sale) => sum + Number(sale.total), 0)),
      online: money(orders.filter((order) => inDay(order.createdAt)).reduce((sum, order) => sum + Number(order.subtotal), 0)),
      invoices: sales.filter((sale) => inDay(sale.createdAt)).length,
    };
  });
  const today = series[DAYS - 1];
  const yesterday = series[DAYS - 2];
  const week = series.slice(-7);
  const previousWeek = series.slice(0, 7);
  const total = (days: typeof series) => money(days.reduce((sum, day) => sum + day.store + day.online, 0));

  const payments = new Map<string, number>();
  for (const sale of sales.filter((entry) => entry.createdAt >= weekAgo)) {
    payments.set(sale.paymentMethod, (payments.get(sale.paymentMethod) ?? 0) + Number(sale.total));
  }

  const models = new Map<string, { quantity: number; total: number }>();
  for (const item of weekItems) {
    const kept = item.quantity - item.returnedQty;
    const entry = models.get(item.name) ?? { quantity: 0, total: 0 };
    models.set(item.name, { quantity: entry.quantity + kept, total: entry.total + kept * Number(item.unitPrice) });
  }

  const count = (...wanted: string[]) => statuses.filter((row) => wanted.includes(row.status)).reduce((sum, row) => sum + row._count, 0);

  res.json({
    today: { store: today.store, online: today.online, invoices: today.invoices, average: today.invoices ? money(today.store / today.invoices) : 0 },
    yesterday: { store: yesterday.store, online: yesterday.online, invoices: yesterday.invoices },
    week: { total: total(week), previous: total(previousWeek) },
    series,
    payments: [...payments.entries()].map(([method, amount]) => ({ method, total: money(amount) })).sort((a, b) => b.total - a.total),
    topModels: [...models.entries()]
      .map(([name, value]) => ({ name, quantity: value.quantity, total: money(value.total) }))
      .filter((model) => model.quantity > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 5),
    orders: { new: count('NEW', 'PREPARING'), shipping: count('SHIPPED'), inWindow: count('DELIVERED', 'PARTIALLY_RETURNED') },
    endingSoon: endingSoon.map(({ items, ...order }) => ({ ...order, pieces: items.reduce((sum, item) => sum + item.quantity, 0) })),
    lowStock,
    lowStockCount,
    lowStockThreshold,
    piecesInStock: pieces._sum.quantity ?? 0,
    recentSales: recentSales.map(({ items, ...sale }) => ({ ...sale, pieces: items.reduce((sum, item) => sum + item.quantity, 0), summary: [...new Set(items.map((item) => item.name))].join('، ') })),
    // Stock keepers see the home screen without the money.
    showMoney: can(req.user, 'sell'),
  });
});
