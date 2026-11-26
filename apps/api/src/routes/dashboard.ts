import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../lib/auth.js';
import { getSetting } from '../lib/settings.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

const DAY = 24 * 60 * 60 * 1000;

dashboardRouter.get('/dashboard', async (_req, res) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const weekStart = new Date(startOfToday.getTime() - 6 * DAY);
  const { lowStockThreshold } = await getSetting('store');

  const [today, weekSales, newOrders, shipping, inWindow, endingSoon, lowStock, pieces] = await Promise.all([
    prisma.sale.aggregate({ where: { createdAt: { gte: startOfToday } }, _sum: { total: true }, _count: true }),
    prisma.sale.findMany({ where: { createdAt: { gte: weekStart } }, select: { total: true, createdAt: true } }),
    prisma.onlineOrder.count({ where: { status: { in: ['NEW', 'PREPARING'] } } }),
    prisma.onlineOrder.count({ where: { status: 'SHIPPED' } }),
    prisma.onlineOrder.count({ where: { status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] } } }),
    prisma.onlineOrder.findMany({
      where: { status: { in: ['DELIVERED', 'PARTIALLY_RETURNED'] } },
      orderBy: { returnDeadline: 'asc' },
      include: { items: true },
      take: 6,
    }),
    prisma.variant.findMany({
      where: { quantity: { lte: lowStockThreshold }, product: { active: true } },
      include: { product: { select: { name: true, modelCode: true } } },
      orderBy: { quantity: 'asc' },
      take: 8,
    }),
    prisma.variant.aggregate({ where: { product: { active: true } }, _sum: { quantity: true } }),
  ]);

  const week = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(weekStart.getTime() + index * DAY);
    const total = weekSales
      .filter((sale) => sale.createdAt >= day && sale.createdAt.getTime() < day.getTime() + DAY)
      .reduce((sum, sale) => sum + Number(sale.total), 0);
    return { date: day.toISOString(), total };
  });

  res.json({
    today: { total: Number(today._sum.total ?? 0), count: today._count },
    week,
    orders: { new: newOrders, shipping, inWindow },
    endingSoon,
    lowStock,
    piecesInStock: pieces._sum.quantity ?? 0,
  });
});
