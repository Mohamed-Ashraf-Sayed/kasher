import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { normalizePhone } from '../lib/pricing.js';

export const customersRouter = Router();
customersRouter.use(requireAuth);
customersRouter.use('/customers', requireCan('sell'));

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
  res.json(
    customers
      .map(({ sales, orders, ...customer }) => {
        const dates = [...sales, ...orders].map((entry) => entry.createdAt.getTime());
        return {
          ...customer,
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
  res.json(customer);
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
  res.json(customer);
});

customersRouter.patch('/customers/:id', async (req, res) => {
  const body = z.object({ name: z.string().trim().min(2), notes: z.string().trim().max(500).nullish() }).parse(req.body);
  res.json(await prisma.customer.update({ where: { id: String(req.params.id) }, data: { name: body.name, notes: body.notes || null } }));
});
