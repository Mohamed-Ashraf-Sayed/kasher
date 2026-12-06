import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { postEntry } from '../lib/accounts.js';
import { balanceSheet, balances, buildJournal, CONTROL_KEYS, DEBIT_NORMAL, ensureChart, incomeStatement, nextCode, partnerBalances, type Line } from '../services/accounting.js';

/** The books: chart of accounts, journal, ledger, statements, partners and profit distribution. */
export const accountingRouter = Router();
accountingRouter.use('/accounting', requireAuth, requireCan('reports'));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.object({ from: day.optional(), to: day.optional() });
const startOf = (value?: string) => (value ? new Date(`${value}T00:00:00`) : undefined);
const endOf = (value?: string) => (value ? new Date(new Date(`${value}T00:00:00`).getTime() + 86_400_000) : undefined);
/** A dated entry is filed at midday so it sorts inside its own day whatever the time zone. */
const dated = (value?: string) => (value ? new Date(`${value}T12:00:00`) : new Date());

async function books() {
  const chart = await ensureChart();
  return { chart, entries: await buildJournal() };
}

accountingRouter.get('/accounting/chart', async (req, res) => {
  const { to } = period.parse(req.query);
  const { chart, entries } = await books();
  const totals = balances(entries, undefined, endOf(to));
  res.json(
    chart.map((account) => {
      const closing = totals.get(account.key)?.closing ?? 0;
      return { id: account.id, key: account.key, code: account.code, name: account.name, group: account.group, system: account.system, manual: !CONTROL_KEYS.has(account.key), balance: money(DEBIT_NORMAL.has(account.group) ? closing : -closing) };
    }),
  );
});

const groups = z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'COGS', 'OPEX', 'ADMIN']);

accountingRouter.post('/accounting/accounts', requireCan('treasury'), async (req, res) => {
  const body = z.object({ name: z.string().trim().min(2).max(60), group: groups }).parse(req.body);
  await ensureChart();
  const expense = body.group === 'OPEX' || body.group === 'ADMIN';
  // An expense account is an expense category: the same name is offered when recording an expense.
  const key = expense ? `EXP:${body.name}` : `CUSTOM:${Date.now().toString(36)}`;
  if (await prisma.ledgerAccount.findFirst({ where: { OR: [{ key }, { name: body.name, group: body.group }] } })) throw new HttpError(409, 'فيه حساب بنفس الاسم');
  const account = await prisma.ledgerAccount.create({ data: { key, code: await nextCode(body.group), name: body.name, group: body.group } });
  await audit(prisma, req.user, 'ledger.account', `حساب جديد في الدليل: ${account.code} ${account.name}`);
  res.status(201).json(account);
});

/** Move an expense between operating and general, or rename an account the owner added. */
accountingRouter.patch('/accounting/accounts/:id', requireCan('treasury'), async (req, res) => {
  const body = z.object({ name: z.string().trim().min(2).max(60).optional(), group: z.enum(['OPEX', 'ADMIN']).optional() }).parse(req.body);
  const account = await prisma.ledgerAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!account) throw notFound('الحساب');
  if (account.system) throw new HttpError(400, 'الحساب ده من أساس الدليل ومبيتعدّلش');
  const expense = account.key.startsWith('EXP:');
  if (body.group && !expense) throw new HttpError(400, 'تغيير النوع للمصاريف بس');
  if (body.name && expense) throw new HttpError(400, 'اسم المصروف هو اسم بنده في المصروفات');
  const updated = await prisma.ledgerAccount.update({
    where: { id: account.id },
    data: { name: body.name, ...(body.group && body.group !== account.group ? { group: body.group, code: await nextCode(body.group) } : {}) },
  });
  res.json(updated);
});

accountingRouter.get('/accounting/journal', async (req, res) => {
  const query = period.extend({ account: z.string().optional() }).parse(req.query);
  const { chart, entries } = await books();
  const names = new Map(chart.map((account) => [account.key, account]));
  const partners = new Map((await prisma.partner.findMany()).map((partner) => [partner.id, partner.name]));
  const from = startOf(query.from);
  const to = endOf(query.to);
  const inRange = entries.filter((entry) => (!from || entry.date >= from) && (!to || entry.date < to) && (!query.account || entry.lines.some((line) => line.key === query.account)));
  const shown = inRange.slice(-400).reverse();
  res.json({
    count: inRange.length,
    total: money(inRange.reduce((sum, entry) => sum + entry.lines.reduce((inner, line) => inner + line.debit, 0), 0)),
    entries: shown.map((entry) => ({
      id: entry.id,
      date: entry.date,
      source: entry.source,
      memo: entry.memo,
      manual: entry.manual ?? null,
      lines: entry.lines.map((line) => ({ key: line.key, code: names.get(line.key)?.code ?? '', name: names.get(line.key)?.name ?? line.key.replace(/^EXP:/, ''), partner: line.partnerId ? (partners.get(line.partnerId) ?? null) : null, debit: line.debit, credit: line.credit })),
    })),
  });
});

/** One account's movements with the balance after each. */
accountingRouter.get('/accounting/ledger', async (req, res) => {
  const query = period.extend({ account: z.string() }).parse(req.query);
  const { chart, entries } = await books();
  const account = chart.find((row) => row.key === query.account);
  if (!account) throw notFound('الحساب');
  const sign = DEBIT_NORMAL.has(account.group) ? 1 : -1;
  const from = startOf(query.from);
  const to = endOf(query.to);
  let balance = 0;
  let opening = 0;
  const rows: { id: string; date: Date; source: string; memo: string; debit: number; credit: number; balance: number }[] = [];
  for (const entry of entries) {
    if (to && entry.date >= to) break;
    for (const line of entry.lines) {
      if (line.key !== account.key) continue;
      balance = money(balance + sign * (line.debit - line.credit));
      if (from && entry.date < from) opening = balance;
      else rows.push({ id: entry.id, date: entry.date, source: entry.source, memo: entry.memo, debit: line.debit, credit: line.credit, balance });
    }
  }
  res.json({ account: { key: account.key, code: account.code, name: account.name, group: account.group }, opening, closing: balance, count: rows.length, rows: rows.slice(-400) });
});

accountingRouter.get('/accounting/trial-balance', async (req, res) => {
  const query = period.parse(req.query);
  const { chart, entries } = await books();
  const totals = balances(entries, startOf(query.from), endOf(query.to));
  const rows = chart
    .map((account) => ({ key: account.key, code: account.code, name: account.name, group: account.group, ...(totals.get(account.key) ?? { opening: 0, debit: 0, credit: 0, closing: 0 }) }))
    .filter((row) => row.opening !== 0 || row.debit !== 0 || row.credit !== 0);
  const side = (pick: (row: (typeof rows)[number]) => number) => money(rows.reduce((sum, row) => sum + pick(row), 0));
  res.json({
    rows,
    totals: { debit: side((row) => row.debit), credit: side((row) => row.credit), closingDebit: side((row) => Math.max(0, row.closing)), closingCredit: side((row) => Math.max(0, -row.closing)) },
  });
});

accountingRouter.get('/accounting/income', async (req, res) => {
  const query = period.parse(req.query);
  const { chart, entries } = await books();
  const from = startOf(query.from);
  const to = endOf(query.to);
  // The same months side by side, for the chart.
  const months: { month: string; revenue: number; expenses: number; net: number }[] = [];
  const last = to ? new Date(to.getTime() - 1) : new Date();
  for (let back = 5; back >= 0; back--) {
    const start = new Date(last.getFullYear(), last.getMonth() - back, 1);
    const end = new Date(last.getFullYear(), last.getMonth() - back + 1, 1);
    const month = incomeStatement(entries, chart, start, end);
    months.push({ month: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`, revenue: month.revenue.total, expenses: money(month.cogs.total + month.operating.total + month.admin.total), net: month.net });
  }
  res.json({ ...incomeStatement(entries, chart, from, to), months });
});

accountingRouter.get('/accounting/balance-sheet', async (req, res) => {
  const query = period.parse(req.query);
  const { chart, entries } = await books();
  res.json(balanceSheet(entries, chart, endOf(query.to) ?? new Date(Date.now() + 1000)));
});

/* ---------- entries a person records ---------- */

interface NewLine extends Line {}

/** Store an entry, and move the safe or bank for every line that touches one. */
async function record(tx: Tx, input: { date: Date; kind: string; memo: string; lines: NewLine[]; userId: string }) {
  const lines = input.lines.filter((line) => line.debit > 0 || line.credit > 0);
  const debit = money(lines.reduce((sum, line) => sum + line.debit, 0));
  const credit = money(lines.reduce((sum, line) => sum + line.credit, 0));
  if (lines.length < 2 || debit <= 0) throw new HttpError(400, 'القيد محتاج طرفين على الأقل');
  if (Math.abs(debit - credit) >= 0.01) throw new HttpError(400, `القيد مش متزن: المدين ${debit} والدائن ${credit}`);
  const entry = await tx.journalEntry.create({
    data: {
      date: input.date,
      kind: input.kind,
      memo: input.memo,
      userId: input.userId,
      lines: { create: lines.map((line) => ({ accountKey: line.key, debit: line.debit, credit: line.credit, partnerId: line.partnerId ?? null })) },
    },
  });
  for (const line of lines) {
    if (!line.key.startsWith('TREASURY:')) continue;
    await postEntry(tx, { accountId: line.key.slice('TREASURY:'.length), amount: money(line.debit - line.credit), kind: 'JOURNAL', note: input.memo, refId: entry.id, userId: input.userId, createdAt: input.date });
  }
  return entry;
}

const lineSchema = z.object({ key: z.string(), debit: z.number().min(0).default(0), credit: z.number().min(0).default(0), partnerId: z.string().nullish() });

accountingRouter.post('/accounting/entries', requireCan('treasury'), async (req, res) => {
  const body = z.object({ date: day.optional(), memo: z.string().trim().min(2).max(200), kind: z.enum(['MANUAL', 'OPENING']).default('MANUAL'), lines: z.array(lineSchema).min(1).max(20) }).parse(req.body);
  const chart = new Set((await ensureChart()).map((account) => account.key));
  const lines = [...body.lines];
  if (body.kind === 'OPENING') {
    // An opening balance names one side only; the other is the opening-balances account.
    const gap = money(lines.reduce((sum, line) => sum + line.debit - line.credit, 0));
    lines.push({ key: 'OPENING', debit: gap < 0 ? -gap : 0, credit: gap > 0 ? gap : 0 });
  }
  for (const line of lines) {
    if (!chart.has(line.key)) throw notFound('الحساب');
    if (CONTROL_KEYS.has(line.key)) throw new HttpError(400, 'الحساب ده بيتحرك من شاشته (العملاء، الموردين، المخزون، الدرج) مش بقيد يدوي');
    if (line.debit > 0 && line.credit > 0) throw new HttpError(400, 'السطر الواحد مدين أو دائن');
  }
  const entry = await prisma.$transaction(async (tx) => {
    const created = await record(tx, { date: dated(body.date), kind: body.kind, memo: body.memo, lines, userId: req.user!.id });
    await audit(tx, req.user, 'journal.create', `قيد رقم ${created.seq}: ${body.memo}`);
    return created;
  });
  res.status(201).json(entry);
});

accountingRouter.delete('/accounting/entries/:id', requireCan('treasury'), async (req, res) => {
  const entry = await prisma.journalEntry.findUnique({ where: { id: String(req.params.id) } });
  if (!entry) throw notFound('القيد');
  await prisma.$transaction(async (tx) => {
    await tx.accountEntry.deleteMany({ where: { refId: entry.id, kind: 'JOURNAL' } });
    await tx.journalEntry.delete({ where: { id: entry.id } });
    await audit(tx, req.user, 'journal.delete', `حذف القيد رقم ${entry.seq}: ${entry.memo}`);
  });
  res.status(204).end();
});

/* ---------- partners ---------- */

accountingRouter.get('/accounting/partners', async (_req, res) => {
  const { chart, entries } = await books();
  const state = partnerBalances(entries, chart);
  const partners = await prisma.partner.findMany({ orderBy: { createdAt: 'asc' } });
  const totals = balances(entries);
  res.json({
    partners: partners.map((partner) => ({
      id: partner.id,
      name: partner.name,
      phone: partner.phone,
      sharePercent: Number(partner.sharePercent),
      active: partner.active,
      capital: state.capital.get(partner.id) ?? 0,
      current: state.current.get(partner.id) ?? 0,
    })),
    shares: money(partners.filter((partner) => partner.active).reduce((sum, partner) => sum + Number(partner.sharePercent), 0)),
    result: state.result,
    distributed: state.distributed,
    undistributed: state.undistributed,
    // Opening balances not yet turned into the partners' capital.
    opening: money(-(totals.get('OPENING')?.closing ?? 0)),
  });
});

const partnerSchema = z.object({ name: z.string().trim().min(2).max(60), phone: z.string().trim().max(20).optional(), sharePercent: z.number().min(0).max(100) });

accountingRouter.post('/accounting/partners', requireCan('treasury'), async (req, res) => {
  const body = partnerSchema.parse(req.body);
  const partner = await prisma.partner.create({ data: { name: body.name, phone: body.phone || null, sharePercent: body.sharePercent } });
  await audit(prisma, req.user, 'partner.create', `شريك جديد: ${partner.name} بنسبة ${body.sharePercent}%`);
  res.status(201).json(partner);
});

accountingRouter.patch('/accounting/partners/:id', requireCan('treasury'), async (req, res) => {
  const body = partnerSchema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
  const before = await prisma.partner.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw notFound('الشريك');
  const partner = await prisma.partner.update({ where: { id: before.id }, data: body });
  if (body.sharePercent !== undefined && body.sharePercent !== Number(before.sharePercent)) {
    await audit(prisma, req.user, 'partner.share', `نسبة ${partner.name} اتغيّرت من ${Number(before.sharePercent)}% إلى ${body.sharePercent}%`);
  }
  res.json(partner);
});

/** Split an amount between the active partners by their shares; the last one takes the rounding. */
async function split(amount: number) {
  const partners = await prisma.partner.findMany({ where: { active: true }, orderBy: { createdAt: 'asc' } });
  const shares = money(partners.reduce((sum, partner) => sum + Number(partner.sharePercent), 0));
  if (!partners.length) throw new HttpError(400, 'سجّل الشركاء الأول');
  if (Math.abs(shares - 100) >= 0.01) throw new HttpError(400, `نسب الشركاء مجموعها ${shares}% ولازم تكون 100%`);
  let left = amount;
  return partners.map((partner, index) => {
    const part = index === partners.length - 1 ? money(left) : money((amount * Number(partner.sharePercent)) / 100);
    left = money(left - part);
    return { partner, amount: part };
  });
}

/** Money or assets a partner puts into the business. */
accountingRouter.post('/accounting/partners/:id/capital', requireCan('treasury'), async (req, res) => {
  const body = z.object({ amount: z.number().positive(), into: z.string(), date: day.optional(), note: z.string().trim().max(160).optional() }).parse(req.body);
  const partner = await prisma.partner.findUnique({ where: { id: String(req.params.id) } });
  if (!partner) throw notFound('الشريك');
  const chart = await ensureChart();
  const target = chart.find((account) => account.key === body.into);
  if (!target || target.group !== 'ASSET' || CONTROL_KEYS.has(target.key)) throw new HttpError(400, 'اختار الخزنة أو البنك أو الأصل اللي دخل فيه رأس المال');
  const entry = await prisma.$transaction(async (tx) => {
    const memo = `رأس مال من ${partner.name}${body.note ? ` — ${body.note}` : ''}`;
    const created = await record(tx, { date: dated(body.date), kind: 'CAPITAL', memo, userId: req.user!.id, lines: [{ key: target.key, debit: body.amount, credit: 0 }, { key: 'CAPITAL', debit: 0, credit: body.amount, partnerId: partner.id }] });
    await audit(tx, req.user, 'partner.capital', `${memo}: ${body.amount} ج.م في «${target.name}»`);
    return created;
  });
  res.status(201).json(entry);
});

/** A partner takes money out; it comes off their current account. */
accountingRouter.post('/accounting/partners/:id/withdraw', requireCan('treasury'), async (req, res) => {
  const body = z.object({ amount: z.number().positive(), accountId: z.string(), date: day.optional(), note: z.string().trim().max(160).optional() }).parse(req.body);
  const partner = await prisma.partner.findUnique({ where: { id: String(req.params.id) } });
  if (!partner) throw notFound('الشريك');
  await ensureChart();
  const entry = await prisma.$transaction(async (tx) => {
    const memo = `مسحوبات ${partner.name}${body.note ? ` — ${body.note}` : ''}`;
    const created = await record(tx, { date: dated(body.date), kind: 'WITHDRAWAL', memo, userId: req.user!.id, lines: [{ key: 'PARTNER_CURRENT', debit: body.amount, credit: 0, partnerId: partner.id }, { key: `TREASURY:${body.accountId}`, debit: 0, credit: body.amount }] });
    await audit(tx, req.user, 'partner.withdraw', `${memo}: ${body.amount} ج.م`);
    return created;
  });
  res.status(201).json(entry);
});

/** Hand profit to the partners' current accounts by their shares. A negative amount charges them a loss. */
accountingRouter.post('/accounting/distributions', requireCan('treasury'), async (req, res) => {
  const body = z.object({ amount: z.number().refine((value) => value !== 0), date: day.optional(), note: z.string().trim().max(160).optional() }).parse(req.body);
  const { chart, entries } = await books();
  const { undistributed } = partnerBalances(entries, chart);
  if (body.amount > 0 ? body.amount > undistributed + 0.009 : body.amount < Math.min(0, undistributed) - 0.009) {
    throw new HttpError(400, `المتاح للتوزيع ${undistributed} ج.م`);
  }
  const parts = await split(Math.abs(body.amount));
  const profit = body.amount > 0;
  const entry = await prisma.$transaction(async (tx) => {
    const memo = `${profit ? 'توزيع أرباح' : 'تحميل خسائر'} على الشركاء${body.note ? ` — ${body.note}` : ''}`;
    const created = await record(tx, {
      date: dated(body.date),
      kind: 'DISTRIBUTION',
      memo,
      userId: req.user!.id,
      lines: [
        { key: 'RETAINED', debit: profit ? body.amount : 0, credit: profit ? 0 : -body.amount },
        ...parts.map((part) => ({ key: 'PARTNER_CURRENT', debit: profit ? 0 : part.amount, credit: profit ? part.amount : 0, partnerId: part.partner.id })),
      ],
    });
    await audit(tx, req.user, 'partner.distribution', `${memo}: ${Math.abs(body.amount)} ج.م`);
    return created;
  });
  res.status(201).json({ entry, parts: parts.map((part) => ({ partner: part.partner.name, amount: part.amount })) });
});

/** The stock, cash and balances the shop started with become the partners' capital, by their shares. */
accountingRouter.post('/accounting/opening/capitalize', requireCan('treasury'), async (req, res) => {
  const body = z.object({ date: day.optional() }).parse(req.body);
  const { entries } = await books();
  const opening = money(-(balances(entries).get('OPENING')?.closing ?? 0));
  if (opening <= 0) throw new HttpError(400, 'مفيش أرصدة افتتاحية موجبة تتحوّل لرأس مال');
  const parts = await split(opening);
  const entry = await prisma.$transaction(async (tx) => {
    const created = await record(tx, {
      date: dated(body.date),
      kind: 'CAPITAL',
      memo: 'تحويل الأرصدة الافتتاحية إلى رأس مال الشركاء',
      userId: req.user!.id,
      lines: [{ key: 'OPENING', debit: opening, credit: 0 }, ...parts.map((part) => ({ key: 'CAPITAL', debit: 0, credit: part.amount, partnerId: part.partner.id }))],
    });
    await audit(tx, req.user, 'partner.capital', `الأرصدة الافتتاحية ${opening} ج.م بقت رأس مال الشركاء`);
    return created;
  });
  res.status(201).json(entry);
});
