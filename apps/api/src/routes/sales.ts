import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { can, requireAuth, requireCan, type AuthUser } from '../lib/auth.js';
import { moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';
import { couponDiscount, priceOf, upsertCustomer } from '../lib/pricing.js';
import { getSetting } from '../lib/settings.js';
import { requireShift } from '../services/shifts.js';
import { assertMayOwe, bankPayments, mainMethod, partOf, recordRefund, resolvePayments } from '../services/payments.js';
import { movePoints, pointsFor } from '../services/loyalty.js';

export const salesRouter = Router();
salesRouter.use(requireAuth);
salesRouter.use('/sales', requireCan('sell'));

// What a piece cost stays out of every invoice sent to the screen.
const saleInclude = { items: { omit: { unitCost: true } }, payments: true, returns: { orderBy: { createdAt: 'asc' }, select: { id: true, amount: true, method: true, reason: true, pieces: true, items: true, createdAt: true, exchangeSale: { select: { id: true, seq: true } } } }, tookBack: { select: { id: true, createdAt: true, amount: true, method: true, reason: true, pieces: true, items: true, sale: { select: { id: true, seq: true, createdAt: true } } } }, cashier: { select: { name: true } }, seller: { select: { name: true } } } as const;
const itemsSchema = z.array(
  z.object({
    variantId: z.string(),
    quantity: z.number().int().positive(),
    /** Taken off each piece on this line only. */
    unitDiscount: z.number().min(0).optional(),
  }),
);

/** Prices include VAT, so the tax is the part of the total that belongs to the state. */
async function vatWithin(total: number) {
  const { vatPercent } = await getSetting('store');
  return money((total * vatPercent) / (100 + vatPercent));
}
const paymentMethod = z.enum(['CASH', 'CARD', 'WALLET', 'INSTAPAY', 'CREDIT']);
/** An invoice can be settled several ways at once; the parts add up to its total. */
const paymentParts = z.array(z.object({ method: paymentMethod, amount: z.number().positive() })).max(5);

/** Turn cart entries into invoice lines, with the price and cost frozen as they are now. */
async function buildLines(tx: Tx, items: z.infer<typeof itemsSchema>) {
  const variants = await tx.variant.findMany({
    where: { id: { in: items.map((item) => item.variantId) } },
    include: { product: true },
  });
  return items.map((item) => {
    const variant = variants.find((v) => v.id === item.variantId);
    if (!variant) throw notFound('صنف في الفاتورة');
    const listPrice = priceOf(variant);
    const unitDiscount = item.unitDiscount ?? 0;
    if (unitDiscount > listPrice) throw new HttpError(400, `الخصم أكبر من سعر ${variant.product.name}`);
    return {
      variantId: variant.id,
      name: variant.product.name,
      sku: variant.sku,
      color: variant.color,
      size: variant.size,
      unitPrice: money(listPrice - unitDiscount),
      listPrice: unitDiscount > 0 ? listPrice : null,
      unitCost: variant.product.costPrice,
      quantity: item.quantity,
    };
  });
}

async function assertMayRefund(user: AuthUser) {
  if (can(user, 'unlimited')) return;
  const { cashierCanRefund } = await getSetting('permissions');
  if (!cashierCanRefund) throw new HttpError(403, 'المرتجع والاستبدال محتاجين المدير');
}

salesRouter.post('/sales', async (req, res) => {
  const body = z
    .object({
      items: itemsSchema.min(1),
      discount: z.number().min(0).default(0),
      couponCode: z.string().trim().max(40).optional(),
      paymentMethod,
      payments: paymentParts.optional(),
      /** Cash handed over, for working out the change. */
      paid: z.number().min(0).optional(),
      /** Who served the customer, when it is not the cashier. */
      sellerId: z.string().optional(),
      /** Loyalty points the customer spends on this invoice. */
      redeemPoints: z.number().int().positive().optional(),
      customerName: z.string().trim().max(80).optional(),
      customerPhone: z.string().trim().max(20).optional(),
      clientRef: z.string().trim().min(8).max(64).optional(),
      /** When the till rang this up, for an invoice kept on the device while the server was out of reach. */
      soldAt: z.string().datetime().optional(),
    })
    .parse(req.body);

  // A sale queued while offline may be sent more than once: answer with the one already saved.
  if (body.clientRef) {
    const existing = await prisma.sale.findUnique({ where: { clientRef: body.clientRef }, include: saleInclude });
    if (existing) {
      res.json(existing);
      return;
    }
  }
  const permissions = await getSetting('permissions');
  // An invoice from an outage is dated when the customer paid, not when the connection came back.
  // A clock that is ahead, or a date older than two weeks, is not trusted and the invoice is dated now.
  const soldAt = body.clientRef && body.soldAt ? new Date(body.soldAt) : null;
  const offline = soldAt !== null && soldAt.getTime() <= Date.now() + 60_000 && Date.now() - soldAt.getTime() < 14 * 86_400_000 ? soldAt : null;

  const sale = await prisma.$transaction(async (tx) => {
    const shift = await requireShift(tx, req.user!.id);
    const lines = await buildLines(tx, body.items);
    const subtotal = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));

    // The cashier's limit covers every discount on the invoice: per piece and on the total.
    const listTotal = lines.reduce((sum, line) => sum + (line.listPrice ?? line.unitPrice) * line.quantity, 0);
    const lineDiscounts = money(listTotal - subtotal);
    if (!can(req.user, 'unlimited') && lineDiscounts + body.discount > money((listTotal * permissions.cashierMaxDiscountPercent) / 100)) {
      throw new HttpError(403, `أقصى خصم مسموح للكاشير ${permissions.cashierMaxDiscountPercent}% — الأكتر محتاج المدير`);
    }
    const coupon = body.couponCode ? await couponDiscount(tx, body.couponCode, subtotal) : null;
    const discount = money(body.discount + (coupon?.amount ?? 0));
    if (discount > subtotal) throw new HttpError(400, 'الخصم أكبر من إجمالي الفاتورة');
    const customer = await upsertCustomer(tx, body.customerName, body.customerPhone);

    // Points come off like money, after every other discount.
    let pointsDiscount = 0;
    if (body.redeemPoints) {
      const loyalty = await getSetting('loyalty');
      if (!loyalty.enabled) throw new HttpError(400, 'نقاط الولاء مش مفعّلة');
      if (!customer) throw new HttpError(400, 'استخدام النقاط محتاج عميل مسجّل برقم موبايله');
      if (body.redeemPoints > customer.points) throw new HttpError(400, `${customer.name} معاه ${customer.points} نقطة بس`);
      if (body.redeemPoints < loyalty.minRedeem) throw new HttpError(400, `أقل عدد نقاط يتستخدم ${loyalty.minRedeem}`);
      pointsDiscount = money(body.redeemPoints * loyalty.pointValue);
      const ceiling = money(((subtotal - discount) * loyalty.maxRedeemPercent) / 100);
      if (pointsDiscount > ceiling) throw new HttpError(400, `النقاط تغطي ${loyalty.maxRedeemPercent}% من الفاتورة بحد أقصى (${ceiling} ج.م) — قلّل عدد النقاط`);
    }
    const total = money(subtotal - discount - pointsDiscount);

    const payments = resolvePayments(total, body.payments, body.paymentMethod);
    const cashPart = partOf(payments, 'CASH');
    const tendered = body.paid ?? cashPart;
    if (body.payments ? tendered < cashPart : (body.paid ?? total) < total) throw new HttpError(400, 'المبلغ المدفوع أقل من الإجمالي');
    await assertMayOwe(tx, customer, partOf(payments, 'CREDIT'), req.user!);

    const seller = body.sellerId ? await tx.user.findFirst({ where: { id: body.sellerId, active: true } }) : null;
    if (body.sellerId && !seller) throw notFound('البائع');
    const pointsEarned = customer ? await pointsFor(total, customer.lifetimePoints) : 0;

    const created = await tx.sale.create({
      data: {
        cashierId: req.user!.id,
        sellerId: seller?.id ?? req.user!.id,
        shiftId: shift.id,
        subtotal,
        discount,
        pointsRedeemed: body.redeemPoints ?? 0,
        pointsDiscount,
        pointsEarned,
        total,
        vat: await vatWithin(total),
        // What was handed over in all: so `paid − total` is the change to give back.
        paid: body.payments ? money(total - cashPart + tendered) : (body.paid ?? total),
        paymentMethod: mainMethod(payments, body.paymentMethod),
        couponCode: coupon?.coupon.code,
        clientRef: body.clientRef,
        ...(offline ? { createdAt: offline } : {}),
        customerId: customer?.id,
        customerName: customer?.name ?? (body.customerName || null),
        customerPhone: customer?.phone ?? (body.customerPhone || null),
        items: { create: lines },
        payments: { create: payments },
      },
      include: saleInclude,
    });
    await bankPayments(tx, payments, { note: `فاتورة رقم ${created.seq}`, refId: created.id, userId: req.user!.id });
    if (customer) {
      const note = `فاتورة رقم ${created.seq}`;
      if (body.redeemPoints) await movePoints(tx, { customerId: customer.id, points: -body.redeemPoints, kind: 'REDEEM', saleId: created.id, note, userId: req.user!.id });
      if (pointsEarned) await movePoints(tx, { customerId: customer.id, points: pointsEarned, kind: 'EARN', saleId: created.id, note, userId: req.user!.id });
      // A first invoice with the shop brings the welcome points, once.
      const loyalty = await getSetting('loyalty');
      if (loyalty.enabled && loyalty.welcomePoints > 0 && (await tx.sale.count({ where: { customerId: customer.id } })) === 1 && (await tx.pointsEntry.count({ where: { customerId: customer.id, kind: 'BONUS' } })) === 0) {
        await movePoints(tx, { customerId: customer.id, points: loyalty.welcomePoints, kind: 'BONUS', saleId: created.id, note: 'نقاط ترحيب بأول فاتورة', userId: req.user!.id });
      }
    }
    if (coupon) await tx.coupon.update({ where: { id: coupon.coupon.id }, data: { usedCount: { increment: 1 } } });
    for (const line of lines) {
      // A piece sold during an outage has already left the shop: the count follows it even below zero, and the stock report shows the gap.
      await moveStock(tx, { variantId: line.variantId, delta: -line.quantity, reason: 'SALE', refId: created.id, userId: req.user!.id, allowNegative: Boolean(offline), note: offline ? 'بيع أثناء انقطاع الاتصال' : undefined });
    }
    if (body.discount + lineDiscounts > 0) {
      await audit(tx, req.user, 'sale.discount', `خصم ${money(body.discount + lineDiscounts)} ج.م على فاتورة رقم ${created.seq}`);
    }
    return created;
  });
  res.status(201).json(sale);
});

salesRouter.get('/sales/invoice/:seq', async (req, res) => {
  const seq = z.coerce.number().int().positive().max(2147483647).parse(req.params.seq);
  const sale = await prisma.sale.findUnique({ where: { seq }, include: saleInclude });
  if (!sale) throw notFound('الفاتورة');
  res.json(sale);
});

salesRouter.get('/sales', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const seq = Number(q.replace(/\D/g, ''));
  const sales = await prisma.sale.findMany({
    where: q ? { OR: [{ customerPhone: { contains: q } }, ...(seq && seq < 2_000_000_000 ? [{ seq }] : [])] } : {},
    include: saleInclude,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json(sales);
});

/**
 * The shop's return terms (Settings → شروط المرتجع). They bind the cashier; a manager's account may go past them,
 * which is how an exception is made.
 */
async function assertReturnTerms(
  sale: { createdAt: Date; discount: unknown; items: { id: string; name: string; listPrice: unknown }[] },
  entries: { itemId: string }[],
  user: AuthUser,
  kind: 'refund' | 'exchange',
) {
  if (can(user, 'unlimited')) return;
  const terms = await getSetting('returns');
  const age = Math.floor((Date.now() - sale.createdAt.getTime()) / 86_400_000);
  if (kind === 'refund') {
    if (!terms.refundAllowed) throw new HttpError(400, 'المحل مش بيرجّع فلوس، استبدال بس');
    if (age > terms.refundDays) throw new HttpError(400, `الفاتورة عدّى عليها ${age} يوم، واسترجاع الفلوس خلال ${terms.refundDays} يوم بس`);
  } else if (age > terms.exchangeDays) {
    throw new HttpError(400, terms.exchangeDays > 0 ? `الفاتورة عدّى عليها ${age} يوم، والاستبدال خلال ${terms.exchangeDays} يوم بس` : 'المحل مش بيستبدل');
  }
  if (!terms.discountedReturnable) {
    const discounted = Number(sale.discount) > 0 ? sale.items.find((item) => entries.some((entry) => entry.itemId === item.id)) : sale.items.find((item) => item.listPrice !== null && entries.some((entry) => entry.itemId === item.id));
    if (discounted) throw new HttpError(400, `${discounted.name} اتباع بخصم، وقطع الخصم مش بترجع`);
  }
}

/** Why the piece came back. The till always sends it; older clients may not. */
const returnReason = z.string().trim().min(2).max(120).optional();
const returnsSchema = z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() }));

/** Put returned pieces back on the shelf and work out what they were actually paid for. */
async function takeBack(tx: Tx, saleId: string, entries: z.infer<typeof returnsSchema>, user: AuthUser, kind: 'refund' | 'exchange', reason?: string) {
  const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: true } });
  if (!sale) throw notFound('الفاتورة');
  await assertReturnTerms(sale, entries, user, kind);
  // A discounted invoice refunds what was actually paid for each piece.
  const gross = Number(sale.subtotal);
  const paidRatio = gross > 0 ? (gross - Number(sale.discount) - Number(sale.pointsDiscount)) / gross : 1;
  let value = 0;
  const taken: { name: string; color: string; size: string; quantity: number; value: number }[] = [];
  for (const entry of entries) {
    const item = sale.items.find((line) => line.id === entry.itemId);
    if (!item) throw notFound('الصنف');
    if (entry.quantity > item.quantity - item.returnedQty) throw new HttpError(400, `الكمية المرتجعة أكبر من المباع: ${item.name}`);
    value += Number(item.unitPrice) * entry.quantity * paidRatio;
    taken.push({ name: item.name, color: item.color, size: item.size, quantity: entry.quantity, value: money(Number(item.unitPrice) * entry.quantity * paidRatio) });
    // Recheck under the database row lock, including repeated lines in the same request.
    const changed = await tx.saleItem.updateMany({
      where: { id: item.id, returnedQty: { lte: item.quantity - entry.quantity } },
      data: { returnedQty: { increment: entry.quantity } },
    });
    if (!changed.count) throw new HttpError(400, `الكمية اتردت قبل كده: ${item.name}`);
    await moveStock(tx, { variantId: item.variantId, delta: entry.quantity, reason: 'SALE_RETURN', refId: sale.id, userId: user.id, note: reason });
  }
  return { sale, value: money(value), taken, pieces: entries.reduce((sum, entry) => sum + entry.quantity, 0) };
}

/** Return pieces from an in-store sale for money back. */
salesRouter.post('/sales/:id/return', async (req, res) => {
  const { items, method, reason } = z.object({ items: returnsSchema.min(1), method: paymentMethod.optional(), reason: returnReason }).parse(req.body);
  await assertMayRefund(req.user!);

  const sale = await prisma.$transaction(async (tx) => {
    const shift = await requireShift(tx, req.user!.id);
    const { sale: existing, value, pieces, taken } = await takeBack(tx, String(req.params.id), items, req.user!, 'refund', reason);
    // Money goes back the way it came unless the cashier says otherwise.
    const returnId = await recordRefund(tx, { sale: existing, amount: value, method: method ?? existing.paymentMethod, shiftId: shift.id, user: req.user!, reason, pieces, items: taken });
    await audit(tx, req.user, 'sale.return', `مرتجع بقيمة ${value} ج.م من فاتورة رقم ${existing.seq}${reason ? ` — السبب: ${reason}` : ''}`);
    return { ...await tx.sale.findUniqueOrThrow({ where: { id: existing.id }, include: saleInclude }), returnId };
  });
  res.json(sale);
});

/**
 * Exchange: pieces come back, other pieces go out, on a new invoice.
 * The value handed back is credit on the new invoice; anything left over is refunded.
 */
salesRouter.post('/sales/:id/exchange', async (req, res) => {
  const body = z
    .object({ returns: returnsSchema.min(1), items: itemsSchema.min(1), paymentMethod, refundMethod: paymentMethod.optional(), paid: z.number().min(0).optional(), reason: returnReason })
    .parse(req.body);
  await assertMayRefund(req.user!);

  const result = await prisma.$transaction(async (tx) => {
    const shift = await requireShift(tx, req.user!.id);
    const { sale: original, value: credit, pieces, taken } = await takeBack(tx, String(req.params.id), body.returns, req.user!, 'exchange', body.reason);
    const lines = await buildLines(tx, body.items);
    const subtotal = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
    const usedCredit = Math.min(credit, subtotal);
    const total = money(subtotal - usedCredit);
    const refundDue = money(credit - usedCredit);
    if (refundDue > 0 && !can(req.user, 'unlimited') && !(await getSetting('returns')).refundAllowed) {
      throw new HttpError(400, `المحل مش بيرجّع فلوس: اختار قطع بقيمة ${credit} ج.م أو أكتر`);
    }
    const paid = body.paid ?? total;
    if (paid < total) throw new HttpError(400, 'المبلغ المدفوع أقل من فرق السعر');
    const payments = resolvePayments(total, undefined, body.paymentMethod);
    const customer = original.customerId ? await tx.customer.findUnique({ where: { id: original.customerId } }) : null;
    await assertMayOwe(tx, customer, partOf(payments, 'CREDIT'), req.user!);

    const created = await tx.sale.create({
      data: {
        cashierId: req.user!.id,
        sellerId: original.sellerId ?? req.user!.id,
        shiftId: shift.id,
        subtotal,
        exchangeCredit: usedCredit,
        exchangeOfId: original.id,
        total,
        vat: await vatWithin(total),
        paid,
        paymentMethod: body.paymentMethod,
        customerId: original.customerId,
        customerName: original.customerName,
        customerPhone: original.customerPhone,
        items: { create: lines },
        payments: { create: payments },
      },
      include: saleInclude,
    });
    for (const line of lines) {
      await moveStock(tx, { variantId: line.variantId, delta: -line.quantity, reason: 'SALE', refId: created.id, userId: req.user!.id });
    }
    await bankPayments(tx, payments, { note: `فاتورة استبدال رقم ${created.seq}`, refId: created.id, userId: req.user!.id });
    // What is left of the returned value goes back the way the cashier chose: cash from the drawer, or a transfer.
    await recordRefund(tx, { sale: original, amount: refundDue, method: body.refundMethod ?? original.paymentMethod, shiftId: shift.id, user: req.user!, reason: body.reason, pieces, items: taken, exchangeSaleId: created.id });
    await audit(tx, req.user, 'sale.exchange', `استبدال من فاتورة رقم ${original.seq} بفاتورة رقم ${created.seq} — رصيد ${credit} ج.م`);
    return { sale: await tx.sale.findUniqueOrThrow({ where: { id: created.id }, include: saleInclude }), credit, refundDue };
  });
  res.status(201).json(result);
});
