import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { getSetting } from '../lib/settings.js';
import { movePoints, tierOf } from '../services/loyalty.js';

export const loyaltyRouter = Router();
loyaltyRouter.use('/loyalty', requireAuth, requireCan('sell'));

const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

/** The programme at a glance: who holds points, what they are worth, and how they moved. */
loyaltyRouter.get('/loyalty/overview', async (_req, res) => {
  const loyalty = await getSetting('loyalty');
  const since = new Date();
  since.setMonth(since.getMonth() - 5, 1);
  since.setHours(0, 0, 0, 0);
  const [customers, entries, recent] = await Promise.all([
    prisma.customer.findMany({ select: { id: true, name: true, phone: true, points: true, lifetimePoints: true } }),
    prisma.pointsEntry.findMany({ where: { createdAt: { gte: since } }, select: { points: true, kind: true, createdAt: true } }),
    prisma.pointsEntry.findMany({ orderBy: { createdAt: 'desc' }, take: 40, include: { customer: { select: { name: true, phone: true } } } }),
  ]);

  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(since);
    date.setMonth(since.getMonth() + index);
    return { month: monthKey(date), earned: 0, redeemed: 0 };
  });
  for (const entry of entries) {
    const slot = months.find((month) => month.month === monthKey(entry.createdAt));
    if (!slot) continue;
    if (entry.kind === 'REDEEM') slot.redeemed -= entry.points;
    else if (entry.points > 0) slot.earned += entry.points;
  }

  const sorted = [...loyalty.tiers].sort((one, other) => one.minPoints - other.minPoints);
  const tiers = sorted.map((tier) => ({ ...tier, members: 0, points: 0 }));
  const members = customers.filter((customer) => customer.lifetimePoints > 0 || customer.points > 0);
  for (const customer of members) {
    const slot = tiers.find((tier) => tier.name === tierOf(customer.lifetimePoints, loyalty).name)!;
    slot.members++;
    slot.points += customer.points;
  }
  const outstanding = members.reduce((sum, customer) => sum + customer.points, 0);
  const current = months[months.length - 1];

  res.json({
    settings: loyalty,
    members: members.length,
    customers: customers.length,
    outstanding,
    // What the shop owes its customers if every point were spent today.
    liability: money(outstanding * loyalty.pointValue),
    earnedThisMonth: current.earned,
    redeemedThisMonth: current.redeemed,
    months,
    tiers,
    top: members
      .sort((one, other) => other.points - one.points)
      .slice(0, 50)
      .map((customer) => {
        const tier = tierOf(customer.lifetimePoints, loyalty);
        return { ...customer, tier: tier.name, value: money(customer.points * loyalty.pointValue), toNext: tier.next ? tier.next.minPoints - customer.lifetimePoints : null, nextTier: tier.next?.name ?? null };
      }),
    recent: recent.map((entry) => ({ id: entry.id, points: entry.points, balance: entry.balance, kind: entry.kind, note: entry.note, createdAt: entry.createdAt, customer: entry.customer.name, phone: entry.customer.phone })),
  });
});

/** One customer's points, line by line. */
loyaltyRouter.get('/loyalty/customers/:id', async (req, res) => {
  const customer = await prisma.customer.findUnique({ where: { id: req.params.id }, select: { id: true, name: true, phone: true, points: true, lifetimePoints: true } });
  if (!customer) throw notFound('العميل');
  const loyalty = await getSetting('loyalty');
  const tier = tierOf(customer.lifetimePoints, loyalty);
  const entries = await prisma.pointsEntry.findMany({ where: { customerId: customer.id }, orderBy: { createdAt: 'desc' }, take: 200 });
  res.json({
    ...customer,
    tier: tier.name,
    multiplier: tier.multiplier,
    nextTier: tier.next?.name ?? null,
    toNext: tier.next ? tier.next.minPoints - customer.lifetimePoints : null,
    value: money(customer.points * loyalty.pointValue),
    entries: entries.map((entry) => ({ id: entry.id, points: entry.points, balance: entry.balance, kind: entry.kind, note: entry.note, createdAt: entry.createdAt })),
  });
});

/** Add or take points by hand: a gift, a complaint settled, a mistake put right. Always with a reason. */
loyaltyRouter.post('/loyalty/customers/:id/adjust', requireCan('unlimited'), async (req, res) => {
  const body = z.object({ points: z.number().int().min(-1_000_000).max(1_000_000), note: z.string().trim().min(2).max(120) }).parse(req.body);
  if (body.points === 0) throw new HttpError(400, 'اكتب عدد النقاط');
  const result = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: String(req.params.id) } });
    if (!customer) throw notFound('العميل');
    if (body.points < 0 && -body.points > customer.points) throw new HttpError(400, `${customer.name} معه ${customer.points} نقطة فقط`);
    const moved = await movePoints(tx, { customerId: customer.id, points: body.points, kind: body.points > 0 ? 'BONUS' : 'ADJUST', note: body.note, userId: req.user!.id });
    await audit(tx, req.user, 'loyalty.adjust', `${moved > 0 ? 'إضافة' : 'خصم'} ${Math.abs(moved)} نقطة ${moved > 0 ? 'لـ' : 'من'} ${customer.name}: ${body.note}`);
    return { points: customer.points + moved };
  });
  res.json(result);
});
