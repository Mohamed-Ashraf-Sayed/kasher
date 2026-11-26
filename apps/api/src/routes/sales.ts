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

export const salesRouter = Router();
salesRouter.use(requireAuth);
salesRouter.use('/sales', requireCan('sell'));

const saleInclude = { items: true, cashier: { select: { name: true } } } as const;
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
const paymentMethod = z.enum(['CASH', 'CARD', 'WALLET', 'INSTAPAY']);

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
      paid: z.number().min(0).optional(),
      customerName: z.string().trim().max(80).optional(),
      customerPhone: z.string().trim().max(20).optional(),
      clientRef: z.string().trim().min(8).max(64).optional(),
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
    const total = money(subtotal - discount);
    const paid = body.paid ?? total;
    if (paid < total) throw new HttpError(400, 'المبلغ المدفوع أقل من الإجمالي');

    const customer = await upsertCustomer(tx, body.customerName, body.customerPhone);
    const created = await tx.sale.create({
      data: {
        cashierId: req.user!.id,
        shiftId: shift.id,
        subtotal,
        discount,
        total,
        vat: await vatWithin(total),
        paid,
        paymentMethod: body.paymentMethod,
        couponCode: coupon?.coupon.code,
        clientRef: body.clientRef,
        customerId: customer?.id,
        customerName: customer?.name ?? (body.customerName || null),
        customerPhone: customer?.phone ?? (body.customerPhone || null),
        items: { create: lines },
      },
      include: saleInclude,
    });
    if (coupon) await tx.coupon.update({ where: { id: coupon.coupon.id }, data: { usedCount: { increment: 1 } } });
    for (const line of lines) {
      await moveStock(tx, { variantId: line.variantId, delta: -line.quantity, reason: 'SALE', refId: created.id, userId: req.user!.id });
    }
    if (body.discount + lineDiscounts > 0) {
      await audit(tx, req.user, 'sale.discount', `خصم ${money(body.discount + lineDiscounts)} ج.م على فاتورة رقم ${created.seq}`);
    }
    return created;
  });
  res.status(201).json(sale);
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

const returnsSchema = z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() }));

/** Put returned pieces back on the shelf and work out what they were actually paid for. */
async function takeBack(tx: Tx, saleId: string, entries: z.infer<typeof returnsSchema>, user: AuthUser) {
  const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: true } });
  if (!sale) throw notFound('الفاتورة');
  // A discounted invoice refunds what was actually paid for each piece.
  const gross = Number(sale.subtotal);
  const paidRatio = gross > 0 ? (gross - Number(sale.discount)) / gross : 1;
  let value = 0;
  for (const entry of entries) {
    const item = sale.items.find((line) => line.id === entry.itemId);
    if (!item) throw notFound('الصنف');
    if (entry.quantity > item.quantity - item.returnedQty) throw new HttpError(400, `الكمية المرتجعة أكبر من المباع: ${item.name}`);
    value += Number(item.unitPrice) * entry.quantity * paidRatio;
    await tx.saleItem.update({ where: { id: item.id }, data: { returnedQty: { increment: entry.quantity } } });
    await moveStock(tx, { variantId: item.variantId, delta: entry.quantity, reason: 'SALE_RETURN', refId: sale.id, userId: user.id });
  }
  return { sale, value: money(value) };
}

/** Return pieces from an in-store sale for money back. */
salesRouter.post('/sales/:id/return', async (req, res) => {
  const { items } = z.object({ items: returnsSchema.min(1) }).parse(req.body);
  await assertMayRefund(req.user!);

  const sale = await prisma.$transaction(async (tx) => {
    const shift = await requireShift(tx, req.user!.id);
    const { sale: existing, value } = await takeBack(tx, String(req.params.id), items, req.user!);
    await tx.saleReturn.create({
      data: { saleId: existing.id, shiftId: shift.id, userId: req.user!.id, amount: value, method: existing.paymentMethod },
    });
    await audit(tx, req.user, 'sale.return', `مرتجع بقيمة ${value} ج.م من فاتورة رقم ${existing.seq}`);
    return tx.sale.findUnique({ where: { id: existing.id }, include: saleInclude });
  });
  res.json(sale);
});

/**
 * Exchange: pieces come back, other pieces go out, on a new invoice.
 * The value handed back is credit on the new invoice; anything left over is refunded.
 */
salesRouter.post('/sales/:id/exchange', async (req, res) => {
  const body = z
    .object({ returns: returnsSchema.min(1), items: itemsSchema.min(1), paymentMethod, paid: z.number().min(0).optional() })
    .parse(req.body);
  await assertMayRefund(req.user!);

  const result = await prisma.$transaction(async (tx) => {
    const shift = await requireShift(tx, req.user!.id);
    const { sale: original, value: credit } = await takeBack(tx, String(req.params.id), body.returns, req.user!);
    const lines = await buildLines(tx, body.items);
    const subtotal = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
    const usedCredit = Math.min(credit, subtotal);
    const total = money(subtotal - usedCredit);
    const refundDue = money(credit - usedCredit);
    const paid = body.paid ?? total;
    if (paid < total) throw new HttpError(400, 'المبلغ المدفوع أقل من فرق السعر');

    const created = await tx.sale.create({
      data: {
        cashierId: req.user!.id,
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
      },
      include: saleInclude,
    });
    for (const line of lines) {
      await moveStock(tx, { variantId: line.variantId, delta: -line.quantity, reason: 'SALE', refId: created.id, userId: req.user!.id });
    }
    if (refundDue > 0) {
      await tx.saleReturn.create({
        data: { saleId: original.id, shiftId: shift.id, userId: req.user!.id, amount: refundDue, method: original.paymentMethod },
      });
    }
    await audit(tx, req.user, 'sale.exchange', `استبدال من فاتورة رقم ${original.seq} بفاتورة رقم ${created.seq} — رصيد ${credit} ج.م`);
    return { sale: created, credit, refundDue };
  });
  res.status(201).json(result);
});
