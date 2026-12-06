import { Router } from 'express';
import { prisma } from '../db.js';
import { can, requireAuth } from '../lib/auth.js';
import { money } from '../lib/http.js';
import { getSetting } from '../lib/settings.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

const DAY = 24 * 60 * 60 * 1000;
const RANGES = [7, 14, 30, 90];

/** Everything the home screen shows for a period, with the period before it for comparison. */
dashboardRouter.get('/dashboard', async (req, res) => {
  const days = RANGES.includes(Number(req.query.days)) ? Number(req.query.days) : 14;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const periodStart = new Date(startOfToday.getTime() - (days - 1) * DAY);
  const from = new Date(periodStart.getTime() - days * DAY);
  const heatFrom = new Date(startOfToday.getTime() - 27 * DAY);
  const { lowStockThreshold, monthlyTarget } = await getSetting('store');
  const yearFrom = new Date(startOfToday.getFullYear(), startOfToday.getMonth() - 11, 1);

  const [yearSales, yearOrders, latestSales] = await Promise.all([
    prisma.sale.findMany({ where: { createdAt: { gte: yearFrom } }, select: { total: true, createdAt: true } }),
    prisma.onlineOrder.findMany({ where: { createdAt: { gte: yearFrom }, status: { not: 'CANCELLED' } }, select: { subtotal: true, createdAt: true } }),
    prisma.sale.findMany({
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: {
        id: true, seq: true, total: true, createdAt: true, paymentMethod: true, customerName: true, customerPhone: true,
        cashier: { select: { name: true } },
        items: { select: { name: true, quantity: true, returnedQty: true } },
      },
    }),
  ]);

  const [sales, orders, statuses, endingSoon, lowStock, lowStockCount, pieces, periodItems, heatSales, recentOrders] = await Promise.all([
    prisma.sale.findMany({
      where: { createdAt: { gte: from } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, seq: true, total: true, createdAt: true, paymentMethod: true, cashier: { select: { name: true } }, items: { select: { name: true, quantity: true } } },
    }),
    prisma.onlineOrder.findMany({ where: { createdAt: { gte: from }, status: { not: 'CANCELLED' } }, select: { subtotal: true, createdAt: true } }),
    prisma.onlineOrder.groupBy({ by: ['status'], _count: true }),
    prisma.onlineOrder.findMany({
      where: { status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] } },
      orderBy: { returnDeadline: 'asc' },
      select: { id: true, seq: true, customerName: true, total: true, deliveredAt: true, returnDeadline: true, items: { select: { quantity: true } } },
      take: 5,
    }),
    // A model's own reorder level wins over the shop-wide one, so the comparison is per row.
    prisma.variant
      .findMany({ where: { product: { active: true } }, include: { product: { select: { name: true, modelCode: true, reorderLevel: true } } }, orderBy: { quantity: 'asc' } })
      .then((rows) => rows.filter((row) => row.quantity <= (row.product.reorderLevel ?? lowStockThreshold))),
    Promise.resolve(0),
    prisma.variant.aggregate({ where: { product: { active: true }, quantity: { gt: 0 } }, _sum: { quantity: true } }),
    prisma.saleItem.findMany({
      where: { sale: { createdAt: { gte: periodStart } } },
      select: { name: true, quantity: true, returnedQty: true, unitPrice: true, variant: { select: { colorHex: true } } },
    }),
    prisma.sale.findMany({ where: { createdAt: { gte: heatFrom } }, select: { createdAt: true } }),
    prisma.onlineOrder.findMany({ orderBy: { createdAt: 'desc' }, take: 6, select: { id: true, seq: true, customerName: true, total: true, createdAt: true, status: true } }),
  ]);

  const dayOf = (start: number) => {
    const inDay = (date: Date) => date.getTime() >= start && date.getTime() < start + DAY;
    const daySales = sales.filter((sale) => inDay(sale.createdAt));
    const dayOrders = orders.filter((order) => inDay(order.createdAt));
    return {
      date: new Date(start).toISOString(),
      store: money(daySales.reduce((sum, sale) => sum + Number(sale.total), 0)),
      online: money(dayOrders.reduce((sum, order) => sum + Number(order.subtotal), 0)),
      invoices: daySales.length,
      orders: dayOrders.length,
    };
  };
  const previous = Array.from({ length: days }, (_, index) => dayOf(from.getTime() + index * DAY));
  const series = Array.from({ length: days }, (_, index) => dayOf(periodStart.getTime() + index * DAY));

  const payments = new Map<string, number>();
  for (const sale of sales.filter((entry) => entry.createdAt >= periodStart)) {
    payments.set(sale.paymentMethod, (payments.get(sale.paymentMethod) ?? 0) + Number(sale.total));
  }

  const models = new Map<string, { quantity: number; total: number; colors: Set<string> }>();
  for (const item of periodItems) {
    const kept = item.quantity - item.returnedQty;
    const entry = models.get(item.name) ?? { quantity: 0, total: 0, colors: new Set<string>() };
    entry.quantity += kept;
    entry.total += kept * Number(item.unitPrice);
    if (item.variant.colorHex) entry.colors.add(item.variant.colorHex);
    models.set(item.name, entry);
  }

  // When the shop is busy: invoices per weekday and hour over the last four weeks.
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const sale of heatSales) heat[sale.createdAt.getDay()][sale.createdAt.getHours()]++;

  const count = (...wanted: string[]) => statuses.filter((row) => wanted.includes(row.status)).reduce((sum, row) => sum + row._count, 0);

  const activity = [
    ...sales.slice(0, 6).map((sale) => ({
      kind: 'sale' as const,
      id: sale.id,
      seq: sale.seq,
      title: [...new Set(sale.items.map((item) => item.name))].join('، '),
      by: sale.cashier.name,
      amount: Number(sale.total),
      at: sale.createdAt,
    })),
    ...recentOrders.map((order) => ({ kind: 'order' as const, id: order.id, seq: order.seq, title: order.customerName, by: order.status, amount: Number(order.total), at: order.createdAt })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 7);

  // Twelve calendar months, oldest first: shop invoices and online orders together.
  const monthly = Array.from({ length: 12 }, (_, index) => {
    const start = new Date(yearFrom.getFullYear(), yearFrom.getMonth() + index, 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    const inMonth = (date: Date) => date >= start && date < end;
    return {
      month: start.toISOString(),
      store: money(yearSales.filter((sale) => inMonth(sale.createdAt)).reduce((sum, sale) => sum + Number(sale.total), 0)),
      online: money(yearOrders.filter((order) => inMonth(order.createdAt)).reduce((sum, order) => sum + Number(order.subtotal), 0)),
    };
  });
  const thisMonth = monthly[11];

  const recentSales = latestSales.map((sale) => {
    const pieces = sale.items.reduce((sum, item) => sum + item.quantity, 0);
    const returned = sale.items.reduce((sum, item) => sum + item.returnedQty, 0);
    return {
      id: sale.id,
      seq: sale.seq,
      createdAt: sale.createdAt,
      customer: sale.customerName ?? null,
      phone: sale.customerPhone ?? null,
      cashier: sale.cashier.name,
      summary: [...new Set(sale.items.map((item) => item.name))].join('، '),
      pieces,
      total: Number(sale.total),
      paymentMethod: sale.paymentMethod,
      status: returned === 0 ? 'COMPLETED' : returned >= pieces ? 'RETURNED' : 'PARTIAL',
    };
  });

  res.json({
    days,
    monthly,
    target: { month: thisMonth.month, sales: money(thisMonth.store + thisMonth.online), goal: monthlyTarget },
    recentSales,
    series,
    previous,
    payments: [...payments.entries()].map(([method, amount]) => ({ method, total: money(amount) })).sort((a, b) => b.total - a.total),
    topModels: [...models.entries()]
      .map(([name, value]) => ({ name, quantity: value.quantity, total: money(value.total), colors: [...value.colors].slice(0, 4) }))
      .filter((model) => model.quantity > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 6),
    pipeline: {
      new: count('NEW', 'PREPARING'),
      shipping: count('SHIPPED'),
      inWindow: count('DELIVERED', 'PARTIALLY_RETURNED'),
      closed: count('CLOSED'),
      returned: count('RETURNED'),
    },
    heat,
    activity,
    endingSoon: endingSoon.map(({ items, ...order }) => ({ ...order, pieces: items.reduce((sum, item) => sum + item.quantity, 0) })),
    lowStock: lowStock.slice(0, 6),
    lowStockCount: lowStock.length,
    lowStockThreshold,
    piecesInStock: pieces._sum.quantity ?? 0,
    // Stock keepers see the home screen without the money.
    showMoney: can(req.user, 'sell'),
  });
});
