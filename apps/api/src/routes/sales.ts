import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { moveStock } from '../lib/stock.js';
import { requireShift } from '../services/shifts.js';

export const salesRouter = Router();
salesRouter.use(requireAuth);

const saleInclude = { items: true, cashier: { select: { name: true } } } as const;

salesRouter.post('/sales', async (req, res) => {
  const body = z
    .object({
      items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().positive() })).min(1),
      discount: z.number().min(0).default(0),
      paymentMethod: z.enum(['CASH', 'CARD', 'WALLET', 'INSTAPAY']),
      paid: z.number().min(0).optional(),
      customerName: z.string().trim().max(80).optional(),
      customerPhone: z.string().trim().max(20).optional(),
    })
    .parse(req.body);

  const sale = await prisma.$transaction(async (tx) => {
    const shift = await requireShift(tx, req.user!.id);
    const variants = await tx.variant.findMany({
      where: { id: { in: body.items.map((item) => item.variantId) } },
      include: { product: true },
    });
    const lines = body.items.map((item) => {
      const variant = variants.find((v) => v.id === item.variantId);
      if (!variant) throw notFound('صنف في الفاتورة');
      return {
        variantId: variant.id,
        name: variant.product.name,
        sku: variant.sku,
        color: variant.color,
        size: variant.size,
        unitPrice: Number(variant.price ?? variant.product.price),
        quantity: item.quantity,
      };
    });
    const subtotal = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
    if (body.discount > subtotal) throw new HttpError(400, 'الخصم أكبر من إجمالي الفاتورة');
    const total = money(subtotal - body.discount);
    const paid = body.paid ?? total;
    if (paid < total) throw new HttpError(400, 'المبلغ المدفوع أقل من الإجمالي');

    const created = await tx.sale.create({
      data: {
        cashierId: req.user!.id,
        shiftId: shift.id,
        subtotal,
        discount: body.discount,
        total,
        paid,
        paymentMethod: body.paymentMethod,
        customerName: body.customerName || null,
        customerPhone: body.customerPhone || null,
        items: { create: lines },
      },
      include: saleInclude,
    });
    for (const line of lines) {
      await moveStock(tx, {
        variantId: line.variantId,
        delta: -line.quantity,
        reason: 'SALE',
        refId: created.id,
        userId: req.user!.id,
      });
    }
    return created;
  });
  res.status(201).json(sale);
});

salesRouter.get('/sales', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const seq = Number(q.replace(/\D/g, ''));
  const sales = await prisma.sale.findMany({
    where: q
      ? { OR: [{ customerPhone: { contains: q } }, ...(seq ? [{ seq }] : [])] }
      : {},
    include: saleInclude,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json(sales);
});

/** Return items from an in-store sale back to stock. */
salesRouter.post('/sales/:id/return', async (req, res) => {
  const { items } = z
    .object({ items: z.array(z.object({ itemId: z.string(), quantity: z.number().int().positive() })).min(1) })
    .parse(req.body);

  const sale = await prisma.$transaction(async (tx) => {
    const existing = await tx.sale.findUnique({ where: { id: String(req.params.id) }, include: { items: true } });
    if (!existing) throw notFound('الفاتورة');
    const shift = await requireShift(tx, req.user!.id);
    // A discounted invoice refunds what was actually paid for each piece.
    const paidRatio = Number(existing.subtotal) > 0 ? Number(existing.total) / Number(existing.subtotal) : 1;
    let refund = 0;
    for (const entry of items) {
      const item = existing.items.find((line) => line.id === entry.itemId);
      if (!item) throw notFound('الصنف');
      if (entry.quantity > item.quantity - item.returnedQty) {
        throw new HttpError(400, `الكمية المرتجعة أكبر من المباع: ${item.name}`);
      }
      refund += Number(item.unitPrice) * entry.quantity * paidRatio;
      await tx.saleItem.update({ where: { id: item.id }, data: { returnedQty: { increment: entry.quantity } } });
      await moveStock(tx, {
        variantId: item.variantId,
        delta: entry.quantity,
        reason: 'SALE_RETURN',
        refId: existing.id,
        userId: req.user!.id,
      });
    }
    await tx.saleReturn.create({
      data: { saleId: existing.id, shiftId: shift.id, userId: req.user!.id, amount: money(refund), method: existing.paymentMethod },
    });
    return tx.sale.findUnique({ where: { id: existing.id }, include: saleInclude });
  });
  res.json(sale);
});
