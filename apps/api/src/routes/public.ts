import { trackingLink } from '../services/carriers.js';
import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { commitStoreOrder, storeQuote, storeBalance } from '../services/store-checkout.js';
import { audit } from '../lib/audit.js';
import { cancelOnlineOrder, paidValue, createOnlineOrder, queueReturns } from '../services/orders.js';
import { handleOrderWebhook, handleProductWebhook, verifyWebhookSignature } from '../services/woo.js';
import { storeCategory } from '../lib/categories.js';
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
  ...storeCategory(product.category),
  season: product.season,
  webPrice: product.webPrice == null ? null : Number(product.webPrice),
  price: Number(product.salePrice ?? product.price),
  regularPrice: Number(product.price),
  images: product.images,
  colorImages: product.colorImages,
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
      include: { category: { include: { parent: true } }, variants: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * perPage,
      take: perPage,
    }),
  ]);
  res.json({ page, perPage, total, returnDays: (await getSetting('store')).returnDays, data: products.map(toPublicProduct) });
});

publicRouter.get('/v1/products/:modelCode', requireApiKey, async (req, res) => {
  const product = await prisma.product.findFirst({
    where: { modelCode: String(req.params.modelCode).toUpperCase(), active: true },
    include: { category: { include: { parent: true } }, variants: true },
  });
  if (!product) throw notFound('الموديل');
  res.json(toPublicProduct(product));
});

publicRouter.post('/v1/store/loyalty', requireApiKey, async (req,res) => {
  res.set('Cache-Control','no-store').json(await storeBalance(req.body));
});
publicRouter.post('/v1/store/quote', requireApiKey, async (req,res) => {
  res.set('Cache-Control','no-store').json(await storeQuote(req.body));
});
publicRouter.post('/v1/store/commit', requireApiKey, async (req,res) => {
  res.json(await commitStoreOrder(req.body));
});

/** Configuration for the WooCommerce theme, without exposing store credentials. */
publicRouter.get('/v1/store/config', requireApiKey, async (_req, res) => {
  const [store, rates] = await Promise.all([
    getSetting('store'),
    prisma.shippingRate.findMany({where:{carrierId:null},orderBy:{governorate:'asc'}}),
  ]);
  res.json({returnDays:store.returnDays,rates:rates.map(r=>({governorate:r.governorate,fee:Number(r.fee)}))});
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

/** The storefront asks to buy available items. Unlike imported orders, this sale can still be refused. */
publicRouter.post('/v1/checkout', requireApiKey, async (req, res) => {
  const body = z.object({
    reference: z.string().uuid(),
    customerName: z.string().trim().min(2).max(100),
    phone: z.string().regex(/^01[0125]\d{8}$/),
    address: z.string().trim().min(5).max(400),
    city: z.string().trim().min(1).max(80),
    shippingFee: z.number().nonnegative(),
    items: z.array(z.object({
      sku: z.string().min(1).max(150),
      quantity: z.number().int().min(1).max(99),
      price: z.number().nonnegative(),
    })).min(1).max(60),
  }).parse(req.body);
  const reference = 'WEB-' + body.reference;
  const externalId = 'api:' + reference;
  const result = await prisma.$transaction(async (tx) => {
    // Serialize retries even if the browser resubmits before the first response.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${externalId}))`;
    const existing = await tx.onlineOrder.findUnique({ where: { externalId } });
    if (existing) return { order: existing, created: false };
    const rate = await tx.shippingRate.findFirst({ where: { governorate: body.city, carrierId: null } });
    if (!rate || Number(rate.fee) !== body.shippingFee) throw new HttpError(409, 'تغيّرت تكلفة الشحن، راجع الإجمالي.');
    const variants = await tx.variant.findMany({
      where: { sku: { in: body.items.map(item => item.sku) }, product: { active: true } },
      include: { product: true },
    });
    if (variants.length !== body.items.length) throw new HttpError(409, 'راجع الأصناف المتاحة في السلة.');
    const items = variants.map(v => {
      const item = body.items.find(line => line.sku === v.sku)!;
      const unitPrice = Number(v.product.webPrice ?? v.price ?? v.product.salePrice ?? v.product.price);
      if (unitPrice !== item.price) throw new HttpError(409, 'تغيّر سعر المنتج، راجع السلة.');
      return { variantId: v.id, quantity: item.quantity, unitPrice };
    }).sort((a,b) => a.variantId.localeCompare(b.variantId));
    const order = await createOnlineOrder(tx, {
      ...body, items, source: 'API', externalId, externalNumber: reference,
      prepaid: false, requireStock: true, shippingFee: Number(rate.fee),
    });
    return { order, created: true };
  });
  res.status(result.created ? 201 : 200).json({ number: result.order.seq, total: Number(result.order.total) });
});

/** Private order lookup. Only a random checkout reference can open a storefront receipt. */
publicRouter.post('/v1/store/order', requireApiKey, async (req, res) => {
  // Only the trusted Woo plugin supplies wooOrderId, after validating the tracking code.
  const { reference, request, wooOrderId, cancel } = z.object({
    cancel:z.boolean().optional(),
    wooOrderId:z.number().int().positive().optional(),
    reference: z.string().uuid(),
    request: z.object({
      id: z.string().uuid(),
      replacementSku:z.string().min(1).max(150).optional(),
      replacementPrice:z.number().nonnegative().optional(),
      reason: z.string().trim().min(2).max(120),
      items: z.array(z.object({
        sku: z.string().min(1).max(150),
        quantity: z.number().int().min(1).max(99),
      })).min(1).max(60),
    }).optional(),
  }).parse(req.body);
  const externalId = wooOrderId ? 'woo:' + wooOrderId : 'api:WEB-' + reference;
  const receipt = await prisma.$transaction(async tx => {
    if (request || cancel) {
      await tx.$queryRaw`SELECT id FROM "OnlineOrder" WHERE "externalId" = ${externalId} FOR UPDATE`;
    }
    const order = await tx.onlineOrder.findUnique({
      where: { externalId },
      include: {
        items: true,
        shipment: { include: { carrier: { select: { name: true, trackingUrlTemplate: true } } } },
        returnsLog: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!order || order.source !== (wooOrderId?'WOOCOMMERCE':'API')) throw notFound('الطلب');
    if (cancel && order.status !== 'CANCELLED') {
      if (!wooOrderId || request) throw new HttpError(409,'راجع طلب الإلغاء.');
      const cancelled = await cancelOnlineOrder(tx,order.id,undefined,true);
      order.status=cancelled.status;
      await audit(tx,undefined,'order.cancel.buyer',`العميل ألغى طلب الموقع رقم ${wooOrderId}`);
    }
    const eligible = ['DELIVERED', 'PARTIALLY_RETURNED'].includes(order.status) &&
      (!order.returnDeadline || order.returnDeadline.getTime() > Date.now());
    const pending = new Map<string, number>();
    for (const entry of order.returnsLog) {
      if (entry.status !== 'PENDING' || !Array.isArray(entry.items)) continue;
      for (const item of entry.items as {itemId:string;quantity:number}[]) {
        pending.set(item.itemId,(pending.get(item.itemId) ?? 0)+item.quantity);
      }
    }
    const remaining = (item:typeof order.items[number]) => eligible
      ? Math.max(0, item.quantity-item.returnedQty-(pending.get(item.id) ?? 0)) : 0;
    if (request && !order.returnsLog.some(log=>log.reference === 'store:'+request.id)) {
      if (!eligible) throw new HttpError(409, 'الطلب غير متاح للإرجاع حاليًا.');
      if (new Set(request.items.map(x=>x.sku)).size !== request.items.length)
        throw new HttpError(400, 'صنف مكرر.');
      const lines = request.items.map(({sku,quantity})=>{
        const line = order.items.find(x=>x.sku===sku);
        if (!line || quantity > remaining(line)) throw new HttpError(409,'راجع الكميات المتاحة للإرجاع.');
        const net = paidValue(line,quantity,pending.get(line.id) ?? 0);
        pending.set(line.id,(pending.get(line.id) ?? 0)+quantity);
        return { net, itemId:line.id, name:line.name, color:line.color, size:line.size, sku, quantity, unitPrice:Number(line.unitPrice) };
      });
      let replacement;
      if (request.replacementSku) {
        if (!wooOrderId || lines.length !== 1 || lines[0].quantity!==1 || lines[0].sku===request.replacementSku)
          throw new HttpError(409,'اختار قطعة واحدة ومقاس أو لون مختلف.');
        const source = order.items.find(l=>l.id===lines[0].itemId)!;
        const variants = await tx.variant.findMany({where:{sku:{in:[source.sku,request.replacementSku]}},include:{product:true}});
        const v = variants.find(l=>l.sku===request.replacementSku);
        if (!v || !v.product.active || v.quantity<1 || !variants.some(l=>l.id===source.variantId && l.productId===v.productId))
          throw new HttpError(409,'البديل مش متاح حاليًا.');
        const price=Number(v.product.webPrice ?? v.price ?? v.product.salePrice ?? v.product.price);
        if (price!==request.replacementPrice) throw new HttpError(409,'اتغير سعر البديل. حدّث الصفحة.');
        replacement={sku:v.sku,color:v.color,size:v.size,price,shippingFee:Number(order.shippingFee)};
      }
      const created = await tx.onlineReturn.create({data:{
        replacement,
        orderId:order.id, source:'WEBSITE', reference:'store:'+request.id,
        reason:request.reason, items:lines, pieces:lines.reduce((s,l)=>s+l.quantity,0),
        value:lines.reduce((s,l)=>s+l.net,0),
      }});
      await queueReturns(tx, order);
      order.returnsLog.unshift(created);
    }
    return {
      number:order.seq, status:order.status, createdAt:order.createdAt,
      canCancel: !!wooOrderId && !order.prepaid && !order.exchangeOfId && ['NEW','PREPARING'].includes(order.status),
      coupon:order.couponCode, discount:Number(order.couponDiscount), points:order.pointsRedeemed,
      pointsDiscount:Number(order.pointsDiscount), pointsEarned:order.pointsEarned, credit:Number(order.exchangeCredit),
      total:Number(order.total), shippingFee:Number(order.shippingFee),
      carrier:order.shipment?.carrier.name ?? null, tracking:order.shipment?.trackingNumber ?? null,
      trackingUrl:trackingLink(order.shipment?.carrier.trackingUrlTemplate, order.shipment?.trackingNumber),
      shippedAt:order.shippedAt, deliveredAt:order.deliveredAt,
      deadline:order.returnDeadline,
      items:order.items.map(l=>({name:l.name,sku:l.sku,color:l.color,size:l.size,price:Number(l.unitPrice),total:paidValue({...l,returnedQty:0},l.quantity),exchangeValue:paidValue(l,1,pending.get(l.id)??0),quantity:l.quantity,returnable:remaining(l)})),
      returns:order.returnsLog.map(r=>({number:r.seq,status:r.status,pieces:r.pieces,refund:Number(r.refund),replacement:r.replacement})),
    };
  });
  res.set('Cache-Control','no-store').json(receipt);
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
  const created = await prisma.$transaction(async tx => {
    const entry = await tx.onlineReturn.create({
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
    await queueReturns(tx, order);
    return entry;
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
