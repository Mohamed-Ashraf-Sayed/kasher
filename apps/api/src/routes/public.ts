import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { createOnlineOrder } from '../services/orders.js';
import { handleOrderWebhook, handleProductWebhook, verifyWebhookSignature } from '../services/woo.js';
import { getSetting } from '../lib/settings.js';

/** Public API for the website (or any other sales channel). Authenticated with an API key. */
export const publicRouter = Router();
publicRouter.use(cors());

const requireApiKey: RequestHandler = async (req, _res, next) => {
  const key = req.header('x-api-key');
  if (!key) throw new HttpError(401, 'API key required (x-api-key header)');
  const keyHash = crypto.createHash('sha256').update(key).digest('hex');
  const record = await prisma.apiKey.findUnique({ where: { keyHash } });
  if (!record || !record.active) throw new HttpError(401, 'Invalid API key');
  prisma.apiKey.update({ where: { id: record.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  next();
};

const toPublicProduct = (product: any) => ({
  modelCode: product.modelCode,
  name: product.name,
  description: product.description,
  category: product.category?.name ?? null,
  price: Number(product.salePrice ?? product.price),
  regularPrice: Number(product.price),
  images: product.images,
  variants: product.variants.map((variant: any) => ({
    sku: variant.sku,
    color: variant.color,
    colorHex: variant.colorHex,
    size: variant.size,
    price: Number(variant.price ?? product.salePrice ?? product.price),
    inStock: Math.max(0, variant.quantity),
  })),
});

publicRouter.get('/v1/products', requireApiKey, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.perPage) || 50));
  const where = { active: true };
  const [total, products] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      include: { category: true, variants: true },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * perPage,
      take: perPage,
    }),
  ]);
  res.json({ page, perPage, total, data: products.map(toPublicProduct) });
});

publicRouter.get('/v1/products/:modelCode', requireApiKey, async (req, res) => {
  const product = await prisma.product.findFirst({
    where: { modelCode: String(req.params.modelCode).toUpperCase(), active: true },
    include: { category: true, variants: true },
  });
  if (!product) throw notFound('الموديل');
  res.json(toPublicProduct(product));
});

/** What delivery costs the customer, per governorate. */
publicRouter.get('/v1/shipping-rates', requireApiKey, async (_req, res) => {
  const rates = await prisma.shippingRate.findMany({ where: { carrierId: null }, orderBy: { governorate: 'asc' } });
  res.json(rates.map((rate) => ({ governorate: rate.governorate, fee: Number(rate.fee) })));
});

/** Stock for a list of SKUs: /v1/stock?sku=A,B,C */
publicRouter.get('/v1/stock', requireApiKey, async (req, res) => {
  const skus = String(req.query.sku ?? '').split(',').map((sku) => sku.trim()).filter(Boolean).slice(0, 200);
  if (skus.length === 0) throw new HttpError(400, 'sku query parameter is required');
  const variants = await prisma.variant.findMany({ where: { sku: { in: skus } }, select: { sku: true, quantity: true } });
  res.json(variants.map((variant) => ({ sku: variant.sku, inStock: Math.max(0, variant.quantity) })));
});

publicRouter.post('/v1/orders', requireApiKey, async (req, res) => {
  const body = z
    .object({
      reference: z.string().trim().min(1).max(60),
      customerName: z.string().trim().min(2),
      phone: z.string().trim().min(8),
      address: z.string().trim().min(3),
      city: z.string().trim().optional(),
      notes: z.string().trim().optional(),
      shippingFee: z.number().min(0).default(0),
      prepaid: z.boolean().default(false),
      items: z
        .array(z.object({ sku: z.string(), quantity: z.number().int().positive(), unitPrice: z.number().min(0).optional() }))
        .min(1),
    })
    .parse(req.body);

  // The reference makes retries safe: the same order is never created twice.
  const externalId = `api:${body.reference}`;
  const existing = await prisma.onlineOrder.findUnique({ where: { externalId } });
  if (existing) {
    res.json({ id: existing.id, number: existing.seq, status: existing.status });
    return;
  }
  const order = await prisma.$transaction((tx) =>
    createOnlineOrder(tx, { ...body, source: 'API', externalId, externalNumber: body.reference }),
  );
  res.status(201).json({ id: order.id, number: order.seq, status: order.status });
});

/** WooCommerce webhooks (order.created, order.updated, product.updated). */
/**
 * A customer asks on the website to send pieces back. The shop sees the request at once
 * and takes the pieces back, or refuses, when they arrive.
 */
publicRouter.post('/v1/orders/:reference/returns', requireApiKey, async (req, res) => {
  const body = z
    .object({
      reference: z.string().trim().min(1).max(60),
      reason: z.string().trim().min(2).max(120),
      note: z.string().trim().max(200).optional(),
      items: z.array(z.object({ sku: z.string(), quantity: z.number().int().positive() })).min(1),
    })
    .parse(req.body);
  const reference = `api:${body.reference}`;
  const existing = await prisma.onlineReturn.findUnique({ where: { reference } });
  if (existing) {
    res.json({ id: existing.id, number: existing.seq, status: existing.status });
    return;
  }
  const wanted = String(req.params.reference);
  const order = await prisma.onlineOrder.findFirst({
    where: { OR: [{ externalId: `api:${wanted}` }, { externalNumber: wanted }, ...(Number.isInteger(Number(wanted)) ? [{ seq: Number(wanted) }] : [])] },
    include: { items: true },
  });
  if (!order) throw notFound('الطلب');
  if (!['SHIPPED', 'DELIVERED', 'PARTIALLY_RETURNED'].includes(order.status)) throw new HttpError(409, 'الطلب ده مش في حالة تسمح بالمرتجع');
  if (order.returnDeadline && order.returnDeadline < new Date()) throw new HttpError(409, 'فترة المرتجع انتهت');
  const lines = body.items.map((entry) => {
    const item = order.items.find((line) => line.sku === entry.sku);
    if (!item) throw new HttpError(400, `الصنف ${entry.sku} مش في الطلب`);
    if (entry.quantity > item.quantity - item.returnedQty) throw new HttpError(400, `الكمية المرتجعة أكبر من المطلوب: ${item.name}`);
    return { itemId: item.id, name: item.name, sku: item.sku, color: item.color, size: item.size, quantity: entry.quantity, unitPrice: Number(item.unitPrice) };
  });
  const created = await prisma.onlineReturn.create({
    data: {
      orderId: order.id,
      source: 'WEBSITE',
      reason: body.reason,
      note: body.note || null,
      reference,
      items: lines,
      pieces: lines.reduce((sum, line) => sum + line.quantity, 0),
      value: lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
    },
  });
  res.status(201).json({ id: created.id, number: created.seq, status: created.status });
});

publicRouter.post('/webhooks/woocommerce', async (req, res) => {
  const topic = req.header('x-wc-webhook-topic');
  // WooCommerce sends an unsigned ping when the webhook is first saved.
  if (!topic) {
    res.json({ ok: true });
    return;
  }
  const { webhookSecret } = await getSetting('woo');
  if (!req.rawBody || !verifyWebhookSignature(req.rawBody, req.header('x-wc-webhook-signature'), webhookSecret)) {
    throw new HttpError(401, 'Invalid webhook signature');
  }
  if (topic.startsWith('order.')) await handleOrderWebhook(req.body);
  else if (topic === 'product.updated') await handleProductWebhook(req.body);
  res.json({ ok: true });
});
