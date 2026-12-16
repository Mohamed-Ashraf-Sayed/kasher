import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { normalizePhone } from '../lib/pricing.js';
import { audit } from '../lib/audit.js';
import { postByMethod } from '../lib/accounts.js';
import { customerBalance, customerBalances, customerStatement } from '../lib/ledger.js';
import { openShift } from '../services/shifts.js';
import { getSetting } from '../lib/settings.js';
import { tierOf } from '../services/loyalty.js';

export const customersRouter = Router();
customersRouter.use(requireAuth);
customersRouter.use('/customers', requireCan('sell'));

customersRouter.post('/customers/:id/store-code', requireCan('unlimited'), async (req,res) => {
  const customerId = String(req.params.id);
  const code = crypto.randomBytes(6).toString('hex').toUpperCase();
  const validUntil = new Date(Date.now()+10*60_000);
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
    const customer = await tx.customer.findUnique({where:{id:customerId}});
    if (!customer) throw notFound('العميل');
    const link = await tx.storeLink.upsert({where:{customerId},create:{customerId,codeHash,validUntil},update:{codeHash,validUntil}});
    if (link.subject) throw new HttpError(409,'العميل مرتبط بحساب موقع بالفعل');
    await audit(tx,req.user,'customer.link.code',`إصدار كود ربط مؤقت للعميل ${customer.name}`);
  });
  res.set('Cache-Control','no-store').json({code});
});

customersRouter.get('/customers', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const customers = await prisma.customer.findMany({
    where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q.replace(/\D/g, '') || q } }] } : {},
    include: {
      sales: { select: { total: true, createdAt: true } },
      orders: { where: { status: { not: 'CANCELLED' } }, select: { total: true, createdAt: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const balances = await customerBalances(prisma, customers.map((customer) => customer.id));
  res.json(
    customers
      .map(({ sales, orders, ...customer }) => {
        const dates = [...sales, ...orders].map((entry) => entry.createdAt.getTime());
        return {
          ...customer,
          openingBalance: Number(customer.openingBalance),
          creditLimit: customer.creditLimit === null ? null : Number(customer.creditLimit),
          balance: balances.get(customer.id) ?? 0,
          purchases: sales.length + orders.length,
          spent: [...sales, ...orders].reduce((sum, entry) => sum + Number(entry.total), 0),
          lastPurchaseAt: dates.length ? new Date(Math.max(...dates)) : null,
        };
      })
      .sort((a, b) => b.spent - a.spent),
  );
});

/** Cashier types a phone number: is this someone we know? */
customersRouter.get('/customers/lookup', async (req, res) => {
  const phone = normalizePhone(String(req.query.phone ?? ''));
  const customer = phone ? await prisma.customer.findUnique({ where: { phone } }) : null;
  // The cashier needs to see what they owe and what points they hold before charging.
  res.json(
    customer && {
      ...customer,
      openingBalance: Number(customer.openingBalance),
      creditLimit: customer.creditLimit === null ? null : Number(customer.creditLimit),
      balance: await customerBalance(prisma, customer.id),
      tier: tierOf(customer.lifetimePoints, await getSetting('loyalty')).name,
    },
  );
});

customersRouter.get('/customers/:id', async (req, res) => {
  const customer = await prisma.customer.findUnique({
    where: { id: String(req.params.id) },
    include: {
      sales: { include: { items: true }, orderBy: { createdAt: 'desc' }, take: 30 },
      orders: { include: { items: true }, orderBy: { createdAt: 'desc' }, take: 30 },
    },
  });
  if (!customer) throw notFound('العميل');
  res.json({
    ...customer,
    openingBalance: Number(customer.openingBalance),
    creditLimit: customer.creditLimit === null ? null : Number(customer.creditLimit),
    balance: await customerBalance(prisma, customer.id),
  });
});

/** Register a customer without an invoice: needed before selling on account or taking a payment. */
customersRouter.post('/customers', async (req, res) => {
  const body = z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().min(6).max(20), notes: z.string().trim().max(500).optional() }).parse(req.body);
  const phone = normalizePhone(body.phone);
  if (!phone) throw new HttpError(400, 'رقم الموبايل مش مظبوط');
  if (await prisma.customer.findUnique({ where: { phone } })) throw new HttpError(409, 'الرقم ده متسجّل لعميل قبل كده');
  res.status(201).json(await prisma.customer.create({ data: { name: body.name, phone, notes: body.notes || null } }));
});

customersRouter.patch('/customers/:id', async (req, res) => {
  const body = z
    .object({
      name: z.string().trim().min(2),
      notes: z.string().trim().max(500).nullish(),
      creditLimit: z.number().min(0).nullish(),
      openingBalance: z.number().optional(),
    })
    .parse(req.body);
  const before = await prisma.customer.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw notFound('العميل');
  const limitChanged = body.creditLimit !== undefined && (body.creditLimit ?? null) !== (before.creditLimit === null ? null : Number(before.creditLimit));
  const openingChanged = body.openingBalance !== undefined && body.openingBalance !== Number(before.openingBalance);
  // How much a customer may owe is a manager's decision.
  if ((limitChanged || openingChanged) && !can(req.user, 'unlimited')) throw new HttpError(403, 'حد الآجل والرصيد الافتتاحي محتاجين المدير');
  const customer = await prisma.customer.update({
    where: { id: before.id },
    data: { name: body.name, notes: body.notes || null, ...(limitChanged ? { creditLimit: body.creditLimit ?? null } : {}), ...(openingChanged ? { openingBalance: body.openingBalance } : {}) },
  });
  if (limitChanged) await audit(prisma, req.user, 'customer.limit', `حد الآجل للعميل ${customer.name} بقى ${body.creditLimit ?? 'مقفول'}`);
  if (openingChanged) await audit(prisma, req.user, 'customer.opening', `الرصيد الافتتاحي للعميل ${customer.name} بقى ${body.openingBalance} ج.م`);
  res.json(customer);
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Statement of account: invoices on account, returns and payments, with the balance after each. */
customersRouter.get('/customers/:id/statement', async (req, res) => {
  const { from, to } = z.object({ from: day.optional(), to: day.optional() }).parse(req.query);
  const customer = await prisma.customer.findUnique({ where: { id: String(req.params.id) } });
  if (!customer) throw notFound('العميل');
  res.json(
    await customerStatement(
      prisma,
      customer.id,
      from ? new Date(`${from}T00:00:00`) : undefined,
      to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) : undefined,
    ),
  );
});

/**
 * Money on a customer's account that is not an invoice: they pay off what they owe (IN),
 * or the shop hands back credit they hold (OUT). Cash goes through the open till.
 */
customersRouter.post('/customers/:id/payments', async (req, res) => {
  const body = z
    .object({
      amount: z.number().positive(),
      method: z.enum(['CASH', 'CARD', 'WALLET', 'INSTAPAY']),
      direction: z.enum(['IN', 'OUT']).default('IN'),
      note: z.string().trim().max(160).optional(),
    })
    .parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: String(req.params.id) } });
    if (!customer) throw notFound('العميل');
    const balance = await customerBalance(tx, customer.id);
    if (body.direction === 'OUT' && body.amount > money(-balance)) throw new HttpError(400, `${customer.name} ملوش رصيد يترد بالمبلغ ده`);
    const shift = body.method === 'CASH' ? await openShift(tx, req.user!.id) : null;
    if (body.method === 'CASH' && !shift) throw new HttpError(409, 'افتح الوردية الأول عشان الكاش يدخل الدرج');
    const signed = body.direction === 'IN' ? body.amount : -body.amount;
    const payment = await tx.customerPayment.create({
      data: { customerId: customer.id, amount: signed, method: body.method, kind: body.direction === 'IN' ? 'PAYMENT' : 'REFUND', note: body.note || null, shiftId: shift?.id ?? null, userId: req.user!.id },
    });
    await postByMethod(tx, body.method, { amount: signed, kind: 'CUSTOMER_PAYMENT', note: `${body.direction === 'IN' ? 'تحصيل من' : 'ردّ إلى'} العميل ${customer.name}`, refId: payment.id, userId: req.user!.id });
    await audit(tx, req.user, 'customer.payment', `${body.direction === 'IN' ? 'تحصيل' : 'ردّ'} ${body.amount} ج.م ${body.direction === 'IN' ? 'من' : 'إلى'} العميل ${customer.name}`);
    return { payment, balance: money(balance - signed) };
  });
  res.status(201).json(result);
});
