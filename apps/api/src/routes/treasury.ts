import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { accountBalance, ensureDefaultAccounts, postEntry } from '../lib/accounts.js';
import { getSetting, setSetting } from '../lib/settings.js';

/** The safe, the bank and the wallets: where money sits once it leaves the till. */
export const treasuryRouter = Router();
treasuryRouter.use(requireAuth);

treasuryRouter.get('/online-postings', requireCan('treasury'), async (req, res) => {
  const rows = await prisma.onlinePosting.findMany({ orderBy: { seq: 'desc' }, take: 100 });
  res.json(rows.map(({ seq, kind, method, accountName, amount, note, reference, userName, createdAt }) =>
    ({ seq, kind, method, accountName, amount: Number(amount), note, reference, userName, createdAt })));
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * The accounts. Anyone who pays suppliers or records expenses needs the names to choose from;
 * the balances are for those who run the treasury.
 */
treasuryRouter.get('/accounts', async (req, res) => {
  if (!can(req.user, 'treasury') && !can(req.user, 'purchasing') && !can(req.user, 'reports') && !can(req.user, 'sell')) {
    throw new HttpError(403, 'الخزنة والبنك محتاجين مدير');
  }
  await ensureDefaultAccounts();
  const [accounts, sums, mapping] = await Promise.all([
    prisma.account.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.accountEntry.groupBy({ by: ['accountId'], _sum: { amount: true } }),
    getSetting('accounts'),
  ]);
  const seesBalances = can(req.user, 'treasury');
  res.json({
    accounts: accounts.map((account) => ({
      id: account.id,
      name: account.name,
      type: account.type,
      active: account.active,
      openingBalance: seesBalances ? Number(account.openingBalance) : null,
      balance: seesBalances ? money(Number(account.openingBalance) + Number(sums.find((row) => row.accountId === account.id)?._sum.amount ?? 0)) : null,
    })),
    mapping,
  });
});

const accountSchema = z.object({ name: z.string().trim().min(2).max(60), type: z.enum(['SAFE', 'BANK', 'WALLET']), openingBalance: z.number().default(0) });

treasuryRouter.post('/accounts', requireCan('treasury'), async (req, res) => {
  const body = accountSchema.parse(req.body);
  const account = await prisma.account.create({ data: body });
  await audit(prisma, req.user, 'account.create', `حساب جديد «${account.name}» برصيد افتتاحي ${body.openingBalance} ج.م`);
  res.status(201).json(account);
});

treasuryRouter.patch('/accounts/:id', requireCan('treasury'), async (req, res) => {
  const body = z.object({ name: z.string().trim().min(2).max(60).optional(), openingBalance: z.number().optional(), active: z.boolean().optional() }).parse(req.body);
  const before = await prisma.account.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw notFound('الحساب');
  if (body.active === false && (await accountBalance(prisma, before.id)) !== 0) throw new HttpError(409, 'الحساب فيه رصيد — حوّله لحساب تاني قبل ما توقفه');
  const account = await prisma.account.update({ where: { id: before.id }, data: body });
  if (body.openingBalance !== undefined && body.openingBalance !== Number(before.openingBalance)) {
    await audit(prisma, req.user, 'account.opening', `الرصيد الافتتاحي لـ«${account.name}» اتغيّر من ${Number(before.openingBalance)} إلى ${body.openingBalance} ج.م`);
  }
  res.json(account);
});

/** Movements on one account with the balance after each, newest last. */
treasuryRouter.get('/accounts/:id/entries', requireCan('treasury'), async (req, res) => {
  const { from, to } = z.object({ from: day, to: day }).parse(req.query);
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000);
  const account = await prisma.account.findUnique({ where: { id: String(req.params.id) } });
  if (!account) throw notFound('الحساب');
  const [before, entries] = await Promise.all([
    prisma.accountEntry.aggregate({ where: { accountId: account.id, createdAt: { lt: start } }, _sum: { amount: true } }),
    prisma.accountEntry.findMany({ where: { accountId: account.id, createdAt: { gte: start, lt: end } }, orderBy: { createdAt: 'asc' } }),
  ]);
  let balance = money(Number(account.openingBalance) + Number(before._sum.amount ?? 0));
  const opening = balance;
  const rows = entries.map((entry) => {
    balance = money(balance + Number(entry.amount));
    return { id: entry.id, date: entry.createdAt, kind: entry.kind, note: entry.note, amount: Number(entry.amount), balance };
  });
  res.json({
    account: { id: account.id, name: account.name, type: account.type },
    opening,
    rows,
    closing: balance,
    totals: { in: money(rows.filter((row) => row.amount > 0).reduce((sum, row) => sum + row.amount, 0)), out: money(rows.filter((row) => row.amount < 0).reduce((sum, row) => sum - row.amount, 0)) },
  });
});

/** Money put in or taken out by hand: the owner's own money, a bank fee, a correction. */
treasuryRouter.post('/accounts/:id/entries', requireCan('treasury'), async (req, res) => {
  const body = z.object({ direction: z.enum(['IN', 'OUT']), amount: z.number().positive(), note: z.string().trim().min(2).max(160) }).parse(req.body);
  await prisma.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { id: String(req.params.id) } });
    if (!account) throw notFound('الحساب');
    await postEntry(tx, { accountId: account.id, amount: body.direction === 'IN' ? body.amount : -body.amount, kind: 'MANUAL', note: body.note, userId: req.user!.id });
    await audit(tx, req.user, 'account.manual', `${body.direction === 'IN' ? 'إيداع' : 'سحب'} ${body.amount} ج.م ${body.direction === 'IN' ? 'في' : 'من'} «${account.name}»: ${body.note}`);
  });
  res.status(201).json({ ok: true });
});

treasuryRouter.post('/accounts/transfer', requireCan('treasury'), async (req, res) => {
  const body = z.object({ fromId: z.string(), toId: z.string(), amount: z.number().positive(), note: z.string().trim().max(160).optional() }).parse(req.body);
  if (body.fromId === body.toId) throw new HttpError(400, 'اختار حسابين مختلفين');
  await prisma.$transaction(async (tx) => {
    const [from, to] = await Promise.all([tx.account.findUnique({ where: { id: body.fromId } }), tx.account.findUnique({ where: { id: body.toId } })]);
    if (!from || !to) throw notFound('الحساب');
    const refId = `transfer-${Date.now()}`;
    await postEntry(tx, { accountId: from.id, amount: -body.amount, kind: 'TRANSFER', note: `تحويل إلى «${to.name}»${body.note ? ` — ${body.note}` : ''}`, refId, userId: req.user!.id });
    await postEntry(tx, { accountId: to.id, amount: body.amount, kind: 'TRANSFER', note: `تحويل من «${from.name}»${body.note ? ` — ${body.note}` : ''}`, refId, userId: req.user!.id });
    await audit(tx, req.user, 'account.transfer', `تحويل ${body.amount} ج.م من «${from.name}» إلى «${to.name}»`);
  });
  res.status(201).json({ ok: true });
});

/** Which account card, wallet and InstaPay money lands in, and which one is the main safe. */
treasuryRouter.put('/settings/accounts', requireCan('treasury'), async (req, res) => {
  const id = z.string().nullable();
  const body = z.object({ safe: id, CARD: id, WALLET: id, INSTAPAY: id }).parse(req.body);
  const known = new Set((await prisma.account.findMany({ select: { id: true } })).map((account) => account.id));
  for (const value of Object.values(body)) if (value && !known.has(value)) throw notFound('الحساب');
  await setSetting('accounts', body);
  res.json(body);
});
