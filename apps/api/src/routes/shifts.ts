import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { openShift, summarizeShift } from '../services/shifts.js';
import { audit } from '../lib/audit.js';
import { postEntry } from '../lib/accounts.js';

export const shiftsRouter = Router();
shiftsRouter.use(requireAuth);
shiftsRouter.use('/shifts', requireCan('sell'));

type Summary = Awaited<ReturnType<typeof summarizeShift>>;

/**
 * Cashiers count the drawer blind: while their shift is open they are not told
 * how much cash the system expects, so the count cannot be adjusted to match.
 */
const forViewer = (summary: Summary, isAdmin: boolean) =>
  isAdmin || summary.closedAt ? summary : { ...summary, expectedCash: null };

shiftsRouter.get('/shifts/current', async (req, res) => {
  const shift = await openShift(prisma, req.user!.id);
  res.json(shift ? forViewer(await summarizeShift(shift.id), can(req.user, 'unlimited')) : null);
});

shiftsRouter.post('/shifts/open', async (req, res) => {
  const { openingCash } = z.object({ openingCash: z.number().min(0) }).parse(req.body);
  if (await openShift(prisma, req.user!.id)) throw new HttpError(409, 'عندك وردية مفتوحة بالفعل');
  const shift = await prisma.shift.create({ data: { userId: req.user!.id, openingCash } });
  res.status(201).json(forViewer(await summarizeShift(shift.id), can(req.user, 'unlimited')));
});

shiftsRouter.post('/shifts/current/cash', async (req, res) => {
  const body = z
    .object({ direction: z.enum(['IN', 'OUT']), amount: z.number().positive(), reason: z.string().trim().min(2).max(120) })
    .parse(req.body);
  const shift = await openShift(prisma, req.user!.id);
  if (!shift) throw new HttpError(409, 'افتح الوردية الأول');
  await prisma.cashMovement.create({
    data: { shiftId: shift.id, amount: body.direction === 'IN' ? body.amount : -body.amount, reason: body.reason },
  });
  res.status(201).json(forViewer(await summarizeShift(shift.id), can(req.user, 'unlimited')));
});

shiftsRouter.post('/shifts/current/close', async (req, res) => {
  const body = z
    .object({
      countedCash: z.number().min(0),
      note: z.string().trim().max(300).optional(),
      /** Hand the counted cash (or part of it) over to the safe as the shift closes. */
      depositTo: z.string().optional(),
      depositAmount: z.number().min(0).optional(),
    })
    .parse(req.body);
  const shift = await openShift(prisma, req.user!.id);
  if (!shift) throw new HttpError(409, 'مفيش وردية مفتوحة');
  const { expectedCash } = await summarizeShift(shift.id);
  const deposit = body.depositTo ? money(body.depositAmount ?? body.countedCash) : 0;
  if (deposit > body.countedCash) throw new HttpError(400, 'المبلغ المورّد أكبر من اللي في الدرج');
  await prisma.$transaction(async (tx) => {
    await tx.shift.update({
      where: { id: shift.id },
      data: { closedAt: new Date(), countedCash: body.countedCash, expectedCash, note: body.note || null },
    });
    if (body.depositTo && deposit > 0) {
      await postEntry(tx, { accountId: body.depositTo, amount: deposit, kind: 'SHIFT_DEPOSIT', note: `توريد وردية رقم ${shift.seq} (${req.user!.name})`, refId: shift.id, userId: req.user!.id });
    }
  });
  const difference = money(body.countedCash - expectedCash);
  await audit(prisma, req.user, 'shift.close', `تقفيل وردية رقم ${shift.seq}: المعدود ${body.countedCash} ج.م، الفرق ${difference} ج.م${deposit > 0 ? `، اتورّد ${deposit} ج.م` : ''}`);
  res.json(await summarizeShift(shift.id));
});

/** Past shifts: a cashier sees their own, an admin sees everyone's. */
shiftsRouter.get('/shifts', async (req, res) => {
  const shifts = await prisma.shift.findMany({
    where: { closedAt: { not: null }, ...(can(req.user, 'reports') ? {} : { userId: req.user!.id }) },
    include: { user: { select: { name: true } } },
    orderBy: { closedAt: 'desc' },
    take: 40,
  });
  res.json(
    shifts.map((shift) => ({
      id: shift.id,
      seq: shift.seq,
      cashier: shift.user.name,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt,
      expectedCash: Number(shift.expectedCash),
      countedCash: Number(shift.countedCash),
      note: shift.note,
    })),
  );
});

shiftsRouter.get('/shifts/:id', async (req, res) => {
  const shift = await prisma.shift.findUnique({ where: { id: String(req.params.id) } });
  if (!shift || (!can(req.user, 'reports') && shift.userId !== req.user!.id)) throw new HttpError(404, 'الوردية غير موجودة');
  res.json(forViewer(await summarizeShift(shift.id), can(req.user, 'unlimited')));
});

/** One day of trading, for the owner. The day is the server's local calendar day. */
shiftsRouter.get('/reports/daily', requireCan('reports'), async (req, res) => {
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date);
  const from = new Date(`${date}T00:00:00`);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  const range = { gte: from, lt: to };

  const [sales, refunds, refundRows, online, shifts] = await Promise.all([
    prisma.sale.findMany({ where: { createdAt: range }, include: { items: true, payments: true, cashier: { select: { name: true } } } }),
    prisma.saleReturn.aggregate({ where: { createdAt: range }, _sum: { amount: true }, _count: true }),
    prisma.saleReturn.groupBy({ by: ['method'], where: { createdAt: range, amount: { gt: 0 } }, _sum: { amount: true }, _count: true }),
    prisma.onlineOrder.aggregate({ where: { createdAt: range, status: { not: 'CANCELLED' } }, _sum: { total: true }, _count: true }),
    prisma.shift.findMany({ where: { openedAt: range }, include: { user: { select: { name: true } } }, orderBy: { openedAt: 'asc' } }),
  ]);

  const tally = <K extends string>(rows: { key: K; total: number; count: number }[]) => {
    const map = new Map<K, { total: number; count: number }>();
    for (const row of rows) {
      const entry = map.get(row.key) ?? { total: 0, count: 0 };
      map.set(row.key, { total: money(entry.total + row.total), count: entry.count + row.count });
    }
    return [...map.entries()].map(([key, value]) => ({ key, ...value })).sort((a, b) => b.total - a.total);
  };

  const total = money(sales.reduce((sum, sale) => sum + Number(sale.total), 0));
  const refunded = Number(refunds._sum.amount ?? 0);
  res.json({
    date,
    sales: {
      count: sales.length,
      total,
      discounts: money(sales.reduce((sum, sale) => sum + Number(sale.discount), 0)),
      pieces: sales.reduce((sum, sale) => sum + sale.items.reduce((n, item) => n + item.quantity, 0), 0),
    },
    refunds: { count: refunds._count, total: refunded, byMethod: refundRows.map((row) => ({ key: row.method, total: Number(row._sum.amount ?? 0), count: row._count })).sort((a, b) => b.total - a.total) },
    exchanges: {
      count: sales.filter((sale) => sale.exchangeOfId).length,
      value: money(sales.reduce((sum, sale) => sum + Number(sale.exchangeCredit), 0)),
    },
    net: money(total - refunded),
    byMethod: tally(sales.flatMap((sale) => sale.payments.map((payment) => ({ key: payment.method, total: Number(payment.amount), count: 1 })))),
    byCashier: tally(sales.map((sale) => ({ key: sale.cashier.name, total: Number(sale.total), count: 1 }))),
    topModels: tally(
      sales.flatMap((sale) => sale.items.map((item) => ({ key: item.name, total: Number(item.unitPrice) * item.quantity, count: item.quantity }))),
    ).slice(0, 8),
    online: { count: online._count, total: Number(online._sum.total ?? 0) },
    shifts: shifts.map((shift) => ({
      id: shift.id,
      seq: shift.seq,
      cashier: shift.user.name,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt,
      expectedCash: shift.expectedCash === null ? null : Number(shift.expectedCash),
      countedCash: shift.countedCash === null ? null : Number(shift.countedCash),
    })),
  });
});
