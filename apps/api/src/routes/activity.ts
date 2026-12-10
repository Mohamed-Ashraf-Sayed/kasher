import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { money, notFound } from '../lib/http.js';
import { can, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/http.js';

/**
 * Two questions the owner asks about the shop floor: where did each model's pieces go,
 * and what did each member of staff do with their shift.
 */
export const activityRouter = Router();
activityRouter.use(requireAuth);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeOf = (query: unknown) => {
  const { from, to } = z.object({ from: day, to: day }).parse(query);
  return { gte: new Date(`${from}T00:00:00`), lt: new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) };
};
const localDay = (date: Date) => date.toLocaleDateString('en-CA');
const daysBetween = (range: { gte: Date; lt: Date }) => {
  const days: string[] = [];
  for (let at = new Date(range.gte); at < range.lt && days.length < 370; at = new Date(at.getTime() + 86_400_000)) days.push(localDay(at));
  return days;
};

/* ---------- stock card: every model's pieces in and out ---------- */

/** Stock is the stock keeper's work and the manager's; a cashier has no use for it. */
activityRouter.use('/reports/movements', (req, _res, next) => {
  if (!can(req.user, 'catalog') && !can(req.user, 'reports')) throw new HttpError(403, 'حركة الأصناف متاحة لمسؤول المخزون والمدير');
  next();
});

/** Every model with what it had at the start of the period, what came in, what went out, and what is left. */
activityRouter.get('/reports/movements', async (req, res) => {
  const range = rangeOf(req.query);
  const [rows, reasons] = await Promise.all([
    prisma.$queryRaw<{ id: string; modelCode: string; name: string; image: string | null; opening: bigint | null; incoming: bigint | null; outgoing: bigint | null; moves: bigint; last: Date | null }[]>(Prisma.sql`
      SELECT p.id, p."modelCode", p.name, p.images[1] AS image,
        SUM(m.delta) FILTER (WHERE m."createdAt" < ${range.gte}) AS opening,
        SUM(m.delta) FILTER (WHERE m."createdAt" >= ${range.gte} AND m.delta > 0) AS incoming,
        -SUM(m.delta) FILTER (WHERE m."createdAt" >= ${range.gte} AND m.delta < 0) AS outgoing,
        COUNT(m.id) FILTER (WHERE m."createdAt" >= ${range.gte}) AS moves,
        MAX(m."createdAt") AS last
      FROM "Product" p
      JOIN "Variant" v ON v."productId" = p.id
      LEFT JOIN "StockMovement" m ON m."variantId" = v.id AND m."createdAt" < ${range.lt}
      WHERE p.active
      GROUP BY p.id
      ORDER BY moves DESC, p."modelCode" ASC`),
    prisma.stockMovement.groupBy({ by: ['reason'], where: { createdAt: range }, _sum: { delta: true }, _count: true }),
  ]);
  const models = rows.map((row) => {
    const opening = Number(row.opening ?? 0);
    const incoming = Number(row.incoming ?? 0);
    const outgoing = Number(row.outgoing ?? 0);
    return { id: row.id, modelCode: row.modelCode, name: row.name, image: row.image, opening, in: incoming, out: outgoing, closing: opening + incoming - outgoing, moves: Number(row.moves), last: row.last };
  });
  res.json({
    models,
    totals: { in: models.reduce((sum, row) => sum + row.in, 0), out: models.reduce((sum, row) => sum + row.out, 0), moved: models.filter((row) => row.moves > 0).length, still: models.filter((row) => row.moves === 0 && row.closing > 0).length },
    reasons: reasons.map((row) => ({ reason: row.reason, pieces: row._sum.delta ?? 0, count: row._count })).sort((a, b) => Math.abs(b.pieces) - Math.abs(a.pieces)),
  });
});

/** One model's card: balances, where pieces came from and went to, and each movement with the document behind it. */
activityRouter.get('/reports/movements/:id', async (req, res) => {
  const range = rangeOf(req.query);
  const product = await prisma.product.findUnique({
    where: { id: String(req.params.id) },
    include: { category: { include: { parent: true } }, variants: { orderBy: [{ color: 'asc' }, { createdAt: 'asc' }] } },
  });
  if (!product) throw notFound('الموديل');
  const all = await prisma.stockMovement.findMany({
    where: { variant: { productId: product.id }, createdAt: { lt: range.lt } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const inRange = all.filter((move) => move.createdAt >= range.gte);

  // The invoice, order or purchase a movement belongs to, so each line can be traced to its paper.
  const idsFor = (...reasons: string[]) => [...new Set(inRange.filter((move) => reasons.includes(move.reason) && move.refId).map((move) => move.refId!))];
  const [sales, orders, purchases, reservations, users] = await Promise.all([
    prisma.sale.findMany({ where: { id: { in: idsFor('SALE', 'SALE_RETURN') } }, select: { id: true, seq: true } }),
    prisma.onlineOrder.findMany({ where: { id: { in: idsFor('ONLINE_ORDER', 'ONLINE_RETURN', 'ONLINE_CANCEL') } }, select: { id: true, seq: true } }),
    prisma.purchase.findMany({ where: { id: { in: idsFor('PURCHASE', 'PURCHASE_RETURN') } }, select: { id: true, seq: true } }),
    prisma.reservation.findMany({ where: { id: { in: idsFor('RESERVATION', 'RESERVATION_CANCEL') } }, select: { id: true, seq: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(inRange.map((move) => move.userId).filter((id): id is string => Boolean(id)))] } }, select: { id: true, name: true } }),
  ]);
  const refs = new Map<string, string>([
    ...sales.map((row) => [row.id, `F-${String(row.seq).padStart(5, '0')}`] as const),
    ...orders.map((row) => [row.id, `W-${String(row.seq).padStart(5, '0')}`] as const),
    ...purchases.map((row) => [row.id, `P-${String(row.seq).padStart(4, '0')}`] as const),
    ...reservations.map((row) => [row.id, `R-${String(row.seq).padStart(4, '0')}`] as const),
  ]);
  const names = new Map(users.map((user) => [user.id, user.name]));
  const variantOf = new Map(product.variants.map((variant) => [variant.id, variant]));

  const opening = all.filter((move) => move.createdAt < range.gte).reduce((sum, move) => sum + move.delta, 0);
  let running = opening;
  const lines = inRange.map((move) => {
    running += move.delta;
    const variant = variantOf.get(move.variantId);
    return {
      id: move.id,
      at: move.createdAt,
      reason: move.reason,
      delta: move.delta,
      balance: running,
      color: variant?.color ?? '',
      size: variant?.size ?? '',
      ref: move.refId ? (refs.get(move.refId) ?? null) : null,
      user: move.userId ? (names.get(move.userId) ?? null) : null,
      note: move.note,
    };
  });

  const days = new Map(daysBetween(range).map((date) => [date, { date, in: 0, out: 0 }]));
  const byReason = new Map<string, { reason: string; in: number; out: number; count: number }>();
  const perVariant = new Map(product.variants.map((variant) => [variant.id, { opening: 0, in: 0, out: 0 }]));
  for (const move of all) {
    const tally = perVariant.get(move.variantId);
    if (move.createdAt < range.gte) {
      if (tally) tally.opening += move.delta;
      continue;
    }
    const side = move.delta > 0 ? 'in' : 'out';
    const size = Math.abs(move.delta);
    if (tally) tally[side] += size;
    const dayRow = days.get(localDay(move.createdAt));
    if (dayRow) dayRow[side] += size;
    const reason = byReason.get(move.reason) ?? { reason: move.reason, in: 0, out: 0, count: 0 };
    reason[side] += size;
    reason.count += 1;
    byReason.set(move.reason, reason);
  }
  const incoming = lines.reduce((sum, line) => sum + Math.max(0, line.delta), 0);
  const outgoing = lines.reduce((sum, line) => sum - Math.min(0, line.delta), 0);

  res.json({
    product: {
      id: product.id,
      modelCode: product.modelCode,
      name: product.name,
      image: product.images[0] ?? null,
      section: [product.category?.parent?.name, product.category?.name].filter(Boolean).join(' / '),
      current: product.variants.reduce((sum, variant) => sum + variant.quantity, 0),
    },
    opening,
    in: incoming,
    out: outgoing,
    closing: opening + incoming - outgoing,
    sold: (byReason.get('SALE')?.out ?? 0) + (byReason.get('ONLINE_ORDER')?.out ?? 0),
    returned: (byReason.get('SALE_RETURN')?.in ?? 0) + (byReason.get('ONLINE_RETURN')?.in ?? 0),
    days: [...days.values()],
    reasons: [...byReason.values()].sort((a, b) => b.in + b.out - (a.in + a.out)),
    variants: product.variants.map((variant) => {
      const tally = perVariant.get(variant.id)!;
      return { id: variant.id, color: variant.color, colorHex: variant.colorHex, size: variant.size, sku: variant.sku, ...tally, closing: tally.opening + tally.in - tally.out, current: variant.quantity };
    }),
    // Newest first, as the shop reads it; the balance on each line is the model's count after that movement.
    lines: lines.reverse().slice(0, 400),
  });
});

/* ---------- staff: what each account sold and did ---------- */

activityRouter.use('/reports/staff', (req, _res, next) => {
  if (!can(req.user, 'reports')) throw new HttpError(403, 'التقارير محتاجة مدير');
  next();
});

const saleShape = {
  id: true,
  seq: true,
  cashierId: true,
  shiftId: true,
  total: true,
  discount: true,
  paymentMethod: true,
  exchangeOfId: true,
  customerName: true,
  createdAt: true,
  items: { select: { name: true, color: true, size: true, quantity: true, unitPrice: true, listPrice: true } },
  payments: { select: { method: true, amount: true } },
} as const;
type SaleRow = Prisma.SaleGetPayload<{ select: typeof saleShape }>;

const piecesOf = (sale: SaleRow) => sale.items.reduce((sum, item) => sum + item.quantity, 0);
const discountOf = (sale: SaleRow) => Number(sale.discount) + sale.items.reduce((sum, item) => sum + (item.listPrice === null ? 0 : (Number(item.listPrice) - Number(item.unitPrice)) * item.quantity), 0);

/** The models a set of invoices moved most, by pieces. */
function topItems(sales: SaleRow[], take: number) {
  const map = new Map<string, { name: string; pieces: number; value: number }>();
  for (const sale of sales) {
    for (const item of sale.items) {
      const row = map.get(item.name) ?? { name: item.name, pieces: 0, value: 0 };
      row.pieces += item.quantity;
      row.value = money(row.value + Number(item.unitPrice) * item.quantity);
      map.set(item.name, row);
    }
  }
  return [...map.values()].sort((a, b) => b.pieces - a.pieces || b.value - a.value).slice(0, take);
}

function methodsOf(sales: SaleRow[]) {
  const map = new Map<string, number>();
  for (const sale of sales) for (const part of sale.payments) map.set(part.method, money((map.get(part.method) ?? 0) + Number(part.amount)));
  return [...map.entries()].map(([method, total]) => ({ method, total })).sort((a, b) => b.total - a.total);
}

/** Everyone who rang up a sale, took a return or ran a shift in the period, side by side. */
activityRouter.get('/reports/staff', async (req, res) => {
  const range = rangeOf(req.query);
  const [users, sales, returns, shifts] = await Promise.all([
    prisma.user.findMany({ select: { id: true, name: true, role: true, avatarUrl: true, active: true } }),
    prisma.sale.findMany({ where: { createdAt: range }, select: saleShape }),
    prisma.saleReturn.findMany({ where: { createdAt: range }, select: { userId: true, amount: true, pieces: true, exchangeSaleId: true } }),
    prisma.shift.findMany({ where: { openedAt: range }, select: { userId: true, openedAt: true, closedAt: true, expectedCash: true, countedCash: true } }),
  ]);
  const dates = daysBetween(range);
  const grand = money(sales.reduce((sum, sale) => sum + Number(sale.total), 0));

  const staff = users
    .map((user) => {
      const own = sales.filter((sale) => sale.cashierId === user.id);
      const back = returns.filter((entry) => entry.userId === user.id);
      const worked = shifts.filter((shift) => shift.userId === user.id);
      const total = money(own.reduce((sum, sale) => sum + Number(sale.total), 0));
      const perDay = new Map(dates.map((date) => [date, 0]));
      for (const sale of own) perDay.set(localDay(sale.createdAt), (perDay.get(localDay(sale.createdAt)) ?? 0) + Number(sale.total));
      const closed = worked.filter((shift) => shift.countedCash !== null && shift.expectedCash !== null);
      return {
        id: user.id,
        name: user.name,
        role: user.role,
        avatarUrl: user.avatarUrl,
        active: user.active,
        invoices: own.length,
        total,
        share: grand > 0 ? Math.round((total / grand) * 1000) / 10 : 0,
        pieces: own.reduce((sum, sale) => sum + piecesOf(sale), 0),
        average: own.length ? money(total / own.length) : 0,
        discounts: money(own.reduce((sum, sale) => sum + discountOf(sale), 0)),
        refunds: { count: back.filter((entry) => !entry.exchangeSaleId).length, amount: money(back.reduce((sum, entry) => sum + Number(entry.amount), 0)) },
        exchanges: own.filter((sale) => sale.exchangeOfId).length,
        shifts: worked.length,
        hours: Math.round(worked.reduce((sum, shift) => sum + ((shift.closedAt ?? new Date()).getTime() - shift.openedAt.getTime()) / 3_600_000, 0) * 10) / 10,
        cashDifference: money(closed.reduce((sum, shift) => sum + Number(shift.countedCash) - Number(shift.expectedCash), 0)),
        top: topItems(own, 1)[0] ?? null,
        days: dates.map((date) => money(perDay.get(date) ?? 0)),
      };
    })
    .filter((row) => row.invoices > 0 || row.refunds.count > 0 || row.shifts > 0 || row.exchanges > 0)
    .sort((a, b) => b.total - a.total);

  res.json({
    dates,
    totals: { total: grand, invoices: sales.length, pieces: sales.reduce((sum, sale) => sum + piecesOf(sale), 0), refunds: money(returns.reduce((sum, entry) => sum + Number(entry.amount), 0)) },
    staff,
  });
});

/** One account in the period: its sales by day and hour, what it sold most, each of its shifts, and every action it took. */
activityRouter.get('/reports/staff/:id', async (req, res) => {
  const range = rangeOf(req.query);
  const user = await prisma.user.findUnique({ where: { id: String(req.params.id) }, select: { id: true, name: true, role: true, avatarUrl: true } });
  if (!user) throw notFound('الحساب');
  const [sales, returns, shifts, actions, punches] = await Promise.all([
    prisma.sale.findMany({ where: { createdAt: range, cashierId: user.id }, select: saleShape, orderBy: { createdAt: 'desc' } }),
    prisma.saleReturn.findMany({
      where: { createdAt: range, userId: user.id },
      select: { id: true, amount: true, method: true, reason: true, pieces: true, createdAt: true, shiftId: true, exchangeSaleId: true, sale: { select: { seq: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.shift.findMany({ where: { userId: user.id, openedAt: range }, include: { cashMovements: { select: { amount: true } } }, orderBy: { openedAt: 'desc' } }),
    prisma.auditLog.findMany({ where: { userId: user.id, createdAt: range }, orderBy: { createdAt: 'desc' }, take: 200 }),
    // The fingerprint device knows staff by their employee record; an account and an employee are the same person when they carry the same name.
    prisma.attendancePunch.findMany({ where: { at: range, employee: { name: user.name } }, select: { at: true }, orderBy: { at: 'asc' } }),
  ]);

  // One line per day the person was in: when they came and left, and what they sold and took back.
  const log = new Map<string, { date: string; punches: Date[]; opened: Date[]; closed: Date[]; acts: Date[]; stillOpen: boolean; invoices: number; total: number; pieces: number; returnedPieces: number; refunds: number; exchanges: number }>();
  const dayOf = (at: Date) => {
    const date = localDay(at);
    let row = log.get(date);
    if (!row) log.set(date, (row = { date, punches: [], opened: [], closed: [], acts: [], stillOpen: false, invoices: 0, total: 0, pieces: 0, returnedPieces: 0, refunds: 0, exchanges: 0 }));
    return row;
  };
  for (const punch of punches) dayOf(punch.at).punches.push(punch.at);
  for (const shift of shifts) {
    const row = dayOf(shift.openedAt);
    row.opened.push(shift.openedAt);
    if (shift.closedAt) row.closed.push(shift.closedAt);
    else row.stillOpen = true;
  }
  for (const sale of sales) {
    const row = dayOf(sale.createdAt);
    row.acts.push(sale.createdAt);
    row.invoices += 1;
    row.total = money(row.total + Number(sale.total));
    row.pieces += piecesOf(sale);
    if (sale.exchangeOfId) row.exchanges += 1;
  }
  for (const entry of returns) {
    const row = dayOf(entry.createdAt);
    row.acts.push(entry.createdAt);
    row.returnedPieces += entry.pieces;
    row.refunds = money(row.refunds + Number(entry.amount));
  }
  const daily = [...log.values()]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ punches: pressed, opened, closed, acts, stillOpen, ...rest }) => {
      const sorted = (times: Date[]) => [...times].sort((a, b) => a.getTime() - b.getTime());
      const byDevice = pressed.length > 0;
      const byShift = opened.length > 0;
      // No fingerprint and no till opened that day (the shift ran on from the day before): the first and last thing they did stand in.
      const arrived = byDevice ? pressed[0] : byShift ? sorted(opened)[0] : (sorted(acts)[0] ?? null);
      const left = byDevice ? (pressed.length > 1 ? pressed.at(-1)! : null) : byShift ? (stillOpen ? null : (sorted(closed).at(-1) ?? null)) : acts.length > 1 ? sorted(acts).at(-1)! : null;
      return { ...rest, arrived, left, source: byDevice ? 'DEVICE' : byShift ? 'SHIFT' : arrived ? 'ACTIVITY' : null, hours: arrived && left ? Math.round(((left.getTime() - arrived.getTime()) / 3_600_000) * 10) / 10 : null };
    });

  const dates = daysBetween(range);
  const perDay = new Map(dates.map((date) => [date, { date, total: 0, invoices: 0 }]));
  const hours = Array.from({ length: 24 }, () => 0);
  for (const sale of sales) {
    const row = perDay.get(localDay(sale.createdAt));
    if (row) {
      row.total = money(row.total + Number(sale.total));
      row.invoices += 1;
    }
    hours[sale.createdAt.getHours()] = money(hours[sale.createdAt.getHours()] + Number(sale.total));
  }
  const total = money(sales.reduce((sum, sale) => sum + Number(sale.total), 0));

  res.json({
    user,
    summary: {
      invoices: sales.length,
      total,
      pieces: sales.reduce((sum, sale) => sum + piecesOf(sale), 0),
      average: sales.length ? money(total / sales.length) : 0,
      discounts: money(sales.reduce((sum, sale) => sum + discountOf(sale), 0)),
      discounted: sales.filter((sale) => discountOf(sale) > 0).length,
      refunds: { count: returns.filter((entry) => !entry.exchangeSaleId).length, amount: money(returns.reduce((sum, entry) => sum + Number(entry.amount), 0)), pieces: returns.reduce((sum, entry) => sum + entry.pieces, 0) },
      exchanges: sales.filter((sale) => sale.exchangeOfId).length,
      biggest: sales.length ? Math.max(...sales.map((sale) => Number(sale.total))) : 0,
    },
    days: [...perDay.values()],
    daily,
    hours,
    methods: methodsOf(sales),
    top: topItems(sales, 10),
    shifts: shifts.map((shift) => {
      const own = sales.filter((sale) => sale.shiftId === shift.id);
      const back = returns.filter((entry) => entry.shiftId === shift.id);
      const expected = shift.expectedCash === null ? null : Number(shift.expectedCash);
      const counted = shift.countedCash === null ? null : Number(shift.countedCash);
      return {
        id: shift.id,
        seq: shift.seq,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        invoices: own.length,
        total: money(own.reduce((sum, sale) => sum + Number(sale.total), 0)),
        pieces: own.reduce((sum, sale) => sum + piecesOf(sale), 0),
        refunds: money(back.reduce((sum, entry) => sum + Number(entry.amount), 0)),
        returnedPieces: back.reduce((sum, entry) => sum + entry.pieces, 0),
        exchanges: own.filter((sale) => sale.exchangeOfId).length,
        discounts: money(own.reduce((sum, sale) => sum + discountOf(sale), 0)),
        cashOut: money(shift.cashMovements.reduce((sum, move) => sum - Math.min(0, Number(move.amount)), 0)),
        expected,
        counted,
        difference: expected === null || counted === null ? null : money(counted - expected),
        top: topItems(own, 3),
        methods: methodsOf(own),
      };
    }),
    returns: returns.slice(0, 60).map((entry) => ({ id: entry.id, at: entry.createdAt, sale: entry.sale.seq, amount: Number(entry.amount), method: entry.method, reason: entry.reason, pieces: entry.pieces, exchange: Boolean(entry.exchangeSaleId) })),
    sales: sales.slice(0, 80).map((sale) => ({ id: sale.id, seq: sale.seq, at: sale.createdAt, total: Number(sale.total), pieces: piecesOf(sale), method: sale.paymentMethod, customer: sale.customerName, exchange: Boolean(sale.exchangeOfId), discount: money(discountOf(sale)), items: sale.items.map((item) => `${item.name} ${item.color} ${item.size}${item.quantity > 1 ? ` ×${item.quantity}` : ''}`) })),
    actions: actions.map((entry) => ({ id: entry.id, at: entry.createdAt, action: entry.action, summary: entry.summary })),
  });
});
