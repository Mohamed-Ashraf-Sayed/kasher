import { prisma, type Tx } from '../db.js';
import { HttpError, money } from '../lib/http.js';

/** The till session a user currently has open, if any. */
export const openShift = (client: Tx | typeof prisma, userId: string) =>
  client.shift.findFirst({ where: { userId, closedAt: null } });

/** Anything that moves money needs an open shift, so every pound lands in a till count. */
export async function requireShift(tx: Tx, userId: string) {
  const shift = await openShift(tx, userId);
  if (!shift) throw new HttpError(409, 'افتح الوردية الأول');
  return shift;
}

const methods = ['CASH', 'CARD', 'WALLET', 'INSTAPAY'] as const;

/** Everything that happened in a shift, and how much cash should be in the drawer. */
export async function summarizeShift(shiftId: string) {
  const [shift, sales, refunds, movements] = await Promise.all([
    prisma.shift.findUniqueOrThrow({ where: { id: shiftId }, include: { user: { select: { name: true } } } }),
    prisma.sale.groupBy({ by: ['paymentMethod'], where: { shiftId }, _sum: { total: true }, _count: true }),
    prisma.saleReturn.groupBy({ by: ['method'], where: { shiftId }, _sum: { amount: true }, _count: true }),
    prisma.cashMovement.findMany({ where: { shiftId }, orderBy: { createdAt: 'asc' } }),
  ]);

  const byMethod = Object.fromEntries(
    methods.map((method) => [method, Number(sales.find((row) => row.paymentMethod === method)?._sum.total ?? 0)]),
  ) as Record<(typeof methods)[number], number>;
  const cashRefunds = Number(refunds.find((row) => row.method === 'CASH')?._sum.amount ?? 0);
  const cashIn = movements.filter((m) => Number(m.amount) > 0).reduce((sum, m) => sum + Number(m.amount), 0);
  const cashOut = movements.filter((m) => Number(m.amount) < 0).reduce((sum, m) => sum - Number(m.amount), 0);

  return {
    id: shift.id,
    seq: shift.seq,
    cashier: shift.user.name,
    openedAt: shift.openedAt,
    closedAt: shift.closedAt,
    openingCash: Number(shift.openingCash),
    sales: {
      count: sales.reduce((sum, row) => sum + row._count, 0),
      total: money(Object.values(byMethod).reduce((sum, value) => sum + value, 0)),
      byMethod,
    },
    refunds: {
      count: refunds.reduce((sum, row) => sum + row._count, 0),
      total: money(refunds.reduce((sum, row) => sum + Number(row._sum.amount ?? 0), 0)),
      cash: cashRefunds,
    },
    cashIn: money(cashIn),
    cashOut: money(cashOut),
    movements: movements.map((m) => ({ id: m.id, amount: Number(m.amount), reason: m.reason, createdAt: m.createdAt })),
    expectedCash: money(Number(shift.openingCash) + byMethod.CASH - cashRefunds + cashIn - cashOut),
    countedCash: shift.countedCash === null ? null : Number(shift.countedCash),
    note: shift.note,
  };
}
