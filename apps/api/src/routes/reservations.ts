import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';
import { priceOf, upsertCustomer } from '../lib/pricing.js';
import { getSetting } from '../lib/settings.js';
import { postByMethod } from '../lib/accounts.js';
import { customerBalance } from '../lib/ledger.js';
import { openShift, requireShift } from '../services/shifts.js';
import { movePoints, pointsFor } from '../services/loyalty.js';
import { bankPayments, mainMethod, resolvePayments, type PaymentPart } from '../services/payments.js';

/**
 * Holding pieces for a customer against a deposit. The pieces leave the shelf at once;
 * the deposit sits on the customer's account as credit until the hold becomes an invoice or is cancelled.
 */
export const reservationsRouter = Router();
reservationsRouter.use(requireAuth);
reservationsRouter.use('/reservations', requireCan('sell'));

const moneyMethod = z.enum(['CASH', 'CARD', 'WALLET', 'INSTAPAY']);
const include = { items: true, customer: { select: { id: true, name: true, phone: true } } } as const;

reservationsRouter.get('/reservations', async (req, res) => {
  const { status } = z.object({ status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED']).optional() }).parse(req.query);
  res.json(await prisma.reservation.findMany({ where: status ? { status } : {}, include, orderBy: { createdAt: 'desc' }, take: 200 }));
});

reservationsRouter.post('/reservations', async (req, res) => {
  const body = z
    .object({
      items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().positive() })).min(1),
      customerName: z.string().trim().min(2).max(80),
      customerPhone: z.string().trim().min(6).max(20),
      deposit: z.number().min(0),
      method: moneyMethod.default('CASH'),
      note: z.string().trim().max(200).optional(),
      expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .parse(req.body);
  const reservation = await prisma.$transaction(async (tx) => {
    const customer = await upsertCustomer(tx, body.customerName, body.customerPhone);
    if (!customer) throw new HttpError(400, 'الحجز محتاج اسم العميل ورقم موبايله');
    const variants = await tx.variant.findMany({ where: { id: { in: body.items.map((item) => item.variantId) } }, include: { product: true } });
    const items = body.items.map((item) => {
      const variant = variants.find((entry) => entry.id === item.variantId);
      if (!variant) throw notFound('صنف في الحجز');
      return { variantId: variant.id, name: variant.product.name, sku: variant.sku, color: variant.color, size: variant.size, unitPrice: priceOf(variant), quantity: item.quantity };
    });
    const total = money(items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0));
    if (body.deposit > total) throw new HttpError(400, 'العربون أكبر من قيمة الحجز');
    const shift = body.deposit > 0 && body.method === 'CASH' ? await openShift(tx, req.user!.id) : null;
    if (body.deposit > 0 && body.method === 'CASH' && !shift) throw new HttpError(409, 'افتح الوردية الأول عشان العربون يدخل الدرج');
    const created = await tx.reservation.create({
      data: {
        customerId: customer.id,
        total,
        deposit: body.deposit,
        note: body.note || null,
        expiresAt: body.expiresAt ? new Date(`${body.expiresAt}T23:59:59`) : null,
        userId: req.user!.id,
        items: { create: items },
      },
      include,
    });
    for (const item of items) {
      await moveStock(tx, { variantId: item.variantId, delta: -item.quantity, reason: 'RESERVATION', refId: created.id, userId: req.user!.id });
    }
    if (body.deposit > 0) {
      const payment = await tx.customerPayment.create({
        data: { customerId: customer.id, amount: body.deposit, method: body.method, kind: 'DEPOSIT', note: `عربون حجز رقم ${created.seq}`, shiftId: shift?.id ?? null, reservationId: created.id, userId: req.user!.id },
      });
      await postByMethod(tx, body.method, { amount: body.deposit, kind: 'CUSTOMER_PAYMENT', note: `عربون حجز رقم ${created.seq} (${customer.name})`, refId: payment.id, userId: req.user!.id });
    }
    await audit(tx, req.user, 'reservation.create', `حجز رقم ${created.seq} للعميل ${customer.name} بعربون ${body.deposit} ج.م`);
    return created;
  });
  res.status(201).json(reservation);
});

/** The customer came back: the hold becomes an invoice, the deposit pays part of it, the rest is paid now. */
reservationsRouter.post('/reservations/:id/complete', async (req, res) => {
  const body = z
    .object({
      method: moneyMethod.default('CASH'),
      payments: z.array(z.object({ method: moneyMethod, amount: z.number().positive() })).max(4).optional(),
      discount: z.number().min(0).default(0),
    })
    .parse(req.body);
  const sale = await prisma.$transaction(async (tx) => {
    const reservation = await tx.reservation.findUnique({ where: { id: String(req.params.id) }, include: { items: { include: { variant: { include: { product: true } } } }, customer: true } });
    if (!reservation) throw notFound('الحجز');
    if (reservation.status !== 'OPEN') throw new HttpError(409, 'الحجز ده اتقفل قبل كده');
    const shift = await requireShift(tx, req.user!.id);
    const subtotal = Number(reservation.total);
    if (body.discount > subtotal) throw new HttpError(400, 'الخصم أكبر من قيمة الحجز');
    const total = money(subtotal - body.discount);
    // The deposit is credit on the customer's account; use what is still there, up to the invoice.
    const credit = Math.max(0, money(-(await customerBalance(tx, reservation.customerId))));
    const fromDeposit = Math.min(total, Number(reservation.deposit), credit);
    const rest = money(total - fromDeposit);
    const paidNow = resolvePayments(rest, body.payments, body.method);
    const payments: PaymentPart[] = [...(fromDeposit > 0 ? [{ method: 'CREDIT' as const, amount: fromDeposit }] : []), ...paidNow];
    const { vatPercent } = await getSetting('store');
    const pointsEarned = await pointsFor(total, reservation.customer.lifetimePoints);
    const created = await tx.sale.create({
      data: {
        cashierId: req.user!.id,
        sellerId: reservation.userId,
        shiftId: shift.id,
        subtotal,
        discount: body.discount,
        total,
        vat: money((total * vatPercent) / (100 + vatPercent)),
        paid: total,
        pointsEarned,
        paymentMethod: mainMethod(paidNow.length ? paidNow : payments, body.method),
        customerId: reservation.customerId,
        customerName: reservation.customer.name,
        customerPhone: reservation.customer.phone,
        items: {
          create: reservation.items.map((item) => ({
            variantId: item.variantId,
            name: item.name,
            sku: item.sku,
            color: item.color,
            size: item.size,
            unitPrice: item.unitPrice,
            unitCost: item.variant.product.costPrice,
            quantity: item.quantity,
          })),
        },
        payments: { create: payments },
      },
      include: { items: true, payments: true, cashier: { select: { name: true } }, seller: { select: { name: true } } },
    });
    await bankPayments(tx, paidNow, { note: `فاتورة رقم ${created.seq} (حجز رقم ${reservation.seq})`, refId: created.id, userId: req.user!.id });
    if (pointsEarned) await movePoints(tx, { customerId: reservation.customerId, points: pointsEarned, kind: 'EARN', saleId: created.id, note: `فاتورة رقم ${created.seq}`, userId: req.user!.id });
    await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'COMPLETED', saleId: created.id, closedAt: new Date() } });
    await audit(tx, req.user, 'reservation.complete', `حجز رقم ${reservation.seq} اتسلّم بفاتورة رقم ${created.seq}`);
    return created;
  });
  res.status(201).json(sale);
});

/** The hold is off: pieces go back on the shelf, and the deposit is handed back or left as credit. */
reservationsRouter.post('/reservations/:id/cancel', async (req, res) => {
  const body = z.object({ refund: z.boolean().default(true), method: moneyMethod.default('CASH') }).parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const reservation = await tx.reservation.findUnique({ where: { id: String(req.params.id) }, include: { items: true, customer: true } });
    if (!reservation) throw notFound('الحجز');
    if (reservation.status !== 'OPEN') throw new HttpError(409, 'الحجز ده اتقفل قبل كده');
    for (const item of reservation.items) {
      await moveStock(tx, { variantId: item.variantId, delta: item.quantity, reason: 'RESERVATION_CANCEL', refId: reservation.id, userId: req.user!.id });
    }
    const credit = Math.max(0, money(-(await customerBalance(tx, reservation.customerId))));
    const refund = body.refund ? Math.min(Number(reservation.deposit), credit) : 0;
    if (refund > 0) {
      const shift = body.method === 'CASH' ? await openShift(tx, req.user!.id) : null;
      if (body.method === 'CASH' && !shift) throw new HttpError(409, 'افتح الوردية الأول عشان العربون يطلع من الدرج');
      const payment = await tx.customerPayment.create({
        data: { customerId: reservation.customerId, amount: -refund, method: body.method, kind: 'REFUND', note: `ردّ عربون حجز رقم ${reservation.seq}`, shiftId: shift?.id ?? null, reservationId: reservation.id, userId: req.user!.id },
      });
      await postByMethod(tx, body.method, { amount: -refund, kind: 'CUSTOMER_PAYMENT', note: `ردّ عربون حجز رقم ${reservation.seq} (${reservation.customer.name})`, refId: payment.id, userId: req.user!.id, allowOverdraw: true });
    }
    await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'CANCELLED', closedAt: new Date() } });
    await audit(tx, req.user, 'reservation.cancel', `إلغاء حجز رقم ${reservation.seq}${refund > 0 ? ` وردّ ${refund} ج.م` : ''}`);
    return { refunded: refund };
  });
  res.json(result);
});
