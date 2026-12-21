import crypto from 'node:crypto';
import type { OrderStatus } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError } from '../lib/http.js';
import { getSetting, type WooSettings } from '../lib/settings.js';
import { createVariant, moveStock, enqueueSync } from '../lib/stock.js';
import { storeCategory } from '../lib/categories.js';
import { cancelOnlineOrder, createOnlineOrder } from './orders.js';

const COLOR_ATTRIBUTE = 'اللون';
const SIZE_ATTRIBUTE = 'المقاس';
const colorNames = ['اللون', 'لون', 'color', 'colour', 'pa_color'];
const sizeNames = ['المقاس', 'مقاس', 'size', 'pa_size'];

async function activeSettings(): Promise<WooSettings> {
  const settings = await getSetting('woo');
  if (!settings.url || !settings.consumerKey || !settings.consumerSecret) {
    throw new HttpError(400, 'بيانات ربط الموقع ناقصة');
  }
  return settings;
}

/** Woo requires OAuth over loopback HTTP. Remote shops always use TLS. */
function authorization(url: URL, method: string, settings: WooSettings) {
  if (url.protocol === 'https:') {
    return 'Basic ' + Buffer.from(settings.consumerKey + ':' + settings.consumerSecret).toString('base64');
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || process.env.NODE_ENV === 'production') {
    throw new HttpError(400, 'استخدم رابط HTTPS للمتجر');
  }
  const fields = {
    oauth_consumer_key: settings.consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
  };
  const encode = (s:string) => encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  const query = [...url.searchParams,...Object.entries(fields)].map(([k,v])=>encode(k)+'='+encode(v)).sort().join('&');
  const base = [method,encode(url.origin+url.pathname),encode(query)].join('&');
  const oauth_signature = crypto.createHmac('sha256',settings.consumerSecret+'&').update(base).digest('base64');
  return 'OAuth '+Object.entries({...fields,oauth_signature}).map(([k,v])=>k+'="'+encode(v)+'"').join(', ');
}

async function wooFetch<T>(settings: WooSettings, method: string, path: string, body?: unknown): Promise<T> {
  const base = settings.url.replace(/\/+$/, '');
  const url = new URL(base+'/wp-json/wc/v3'+path);
  const response = await fetch(url, {
    method,
    redirect: 'error',
    headers: { Authorization: authorization(url,method,settings), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`الموقع ردّ برد غير متوقع (${response.status})`);
  }
  if (!response.ok) throw new Error(`WooCommerce ${response.status}: ${json?.message ?? text.slice(0, 200)}`);
  return json as T;
}

export async function testConnection() {
  const settings = await activeSettings();
  const status = await wooFetch<any>(settings, 'GET', '/system_status?_fields=environment');
  return { version: status?.environment?.version ?? null, siteUrl: status?.environment?.site_url ?? settings.url };
}

const variationPayload = (
  variant: { sku: string; color: string; size: string; quantity: number; price: unknown },
  basePrice: unknown,
  salePrice: unknown,
  webPrice: unknown = null,
) => ({
  sku: variant.sku,
  // A website price of its own replaces the shop price there, promotion included.
  regular_price: String(webPrice ?? variant.price ?? basePrice),
  // An empty string clears a promotion that has ended.
  sale_price: webPrice === null && variant.price === null && salePrice !== null ? String(salePrice) : '',
  manage_stock: true,
  stock_quantity: Math.max(0, variant.quantity),
  attributes: [
    { name: COLOR_ATTRIBUTE, option: variant.color },
    { name: SIZE_ATTRIBUTE, option: variant.size },
  ],
});

/** Create or update the model on the website as a variable product with one variation per colour/size. */
export async function pushProduct(productId: string, options: { withImages?: boolean } = {}) {
  const settings = await activeSettings();
  const product = await prisma.product.findUnique({ where: { id: productId }, include: { variants: true, category:{include:{parent:true}} } });
  if (!product) return;

  const payload: Record<string, unknown> = {
    name: product.name,
    type: 'variable',
    meta_data: [
      {key: '_vero_section',value:storeCategory(product.category).section ?? ''},
      {key: '_vero_category',value:storeCategory(product.category).category ?? ''},
      {key: '_vero_category_path',value:storeCategory(product.category).path ?? ''},
      {key: '_vero_season',value:product.season ?? ''},
      {key: '_vero_colors',value:JSON.stringify(Object.fromEntries(product.variants.map(v=>[v.color,v.colorHex])))},
    ],
    sku: product.modelCode,
    description: product.description ?? '',
    status: product.active ? 'publish' : 'draft',
    attributes: [
      { name: COLOR_ATTRIBUTE, visible: true, variation: true, options: [...new Set(product.variants.map((v) => v.color))] },
      { name: SIZE_ATTRIBUTE, visible: true, variation: true, options: [...new Set(product.variants.map((v) => v.size))] },
    ],
  };

  let wooId = product.wooId;
  type RemoteProduct = { id: number; images?: { id: number; src: string }[] };
  let remote: RemoteProduct;
  if (!wooId) {
    remote = await wooFetch<RemoteProduct>(settings, 'POST', '/products', {
      ...payload,
      images: product.images.map((src) => ({ src })),
    });
    wooId = remote.id;
  } else if (options.withImages) {
    // WooCommerce downloads every `src` it is given again, so pictures it already has are sent by id.
    const current = await wooFetch<RemoteProduct>(settings, 'GET', `/products/${wooId}?_fields=id,images`);
    const known = new Map((current.images ?? []).map((image) => [image.src, image.id]));
    remote = await wooFetch<RemoteProduct>(settings, 'PUT', `/products/${wooId}`, {
      ...payload,
      images: product.images.map((src) => (known.has(src) ? { id: known.get(src) } : { src })),
    });
  } else {
    remote = await wooFetch<RemoteProduct>(settings, 'PUT', `/products/${wooId}`, payload);
  }
  // After an image push the website's own copies become the reference, so the next push sends ids only.
  const imagesSent = !product.wooId || options.withImages;
  const remoteImages = remote.images ?? [];
  const mapped = Object.entries(product.colorImages as Record<string, string>);
  // Woo changes upload URLs. Resolve by submitted position only when we sent that exact gallery.
  // On subsequent pushes match URLs, so a reordered gallery cannot silently swap colours.
  const photos = new Map(mapped.flatMap(([color, src]) => {
    const index = product.images.indexOf(src);
    const image = imagesSent ? remoteImages[index] : remoteImages.find(row => row.src === src);
    return image?.id && image.src ? [[color, image] as const] : [];
  }));
  await prisma.product.update({
    where: { id: product.id },
    data: { wooId, ...(imagesSent && remoteImages.length ? {
      images: remoteImages.map(image => image.src),
      colorImages: Object.fromEntries(Array.from(photos, ([color, image]) => [color, image.src])),
    } : {}) },
  });
  // Store the POS choice separately so removing it preserves native WooCommerce images.
  const photoMeta = (color: string) => ({
    meta_data: [{ key: '_vero_pos_photo', value: String(photos.get(color)?.id ?? 0) }],
  });

  for (let start = 0; start < product.variants.length; start += 50) {
    const chunk = product.variants.slice(start, start + 50);
    const result = await wooFetch<{ create?: any[];update?: any[] }>(settings, 'POST', `/products/${wooId}/variations/batch`, {
      create: chunk.filter((v) => !v.wooId).map((v) => ({ ...variationPayload(v, product.price, product.salePrice, product.webPrice), ...photoMeta(v.color) })),
      update: chunk.filter((v) => v.wooId).map((v) => ({ id: v.wooId, ...photoMeta(v.color), ...variationPayload(v, product.price, product.salePrice, product.webPrice) })),
    });
    for (const updated of result.update ?? []) {
      if (updated.error) throw new Error('WooCommerce: '+updated.error.message);
    }
    for (const created of result.create ?? []) {
      if (created.error) throw new Error(`WooCommerce: ${created.error.message}`);
      await prisma.variant.update({ where: { sku: created.sku }, data: { wooId: created.id } });
    }
  }
  await prisma.product.update({ where: { id: product.id }, data: { wooSyncedAt: new Date() } });
}

export async function pushStock(variantId: string) {
  const variant = await prisma.variant.findUnique({ where: { id: variantId }, include: { product: true } });
  if (!variant) return;
  if (!variant.wooId || !variant.product.wooId) return pushProduct(variant.productId);
  const settings = await activeSettings();
  await wooFetch(settings, 'PUT', `/products/${variant.product.wooId}/variations/${variant.wooId}`, {
    manage_stock: true,
    stock_quantity: Math.max(0, variant.quantity),
  });
}

function attribute(attributes: { name: string; option: string }[], names: string[], fallbackIndex: number) {
  const found = attributes.find((a) => names.includes(a.name.toLowerCase()));
  return (found ?? attributes[fallbackIndex])?.option ?? 'موحد';
}

/**
 * Put a shop coupon on the website under the same code, or take it off when it is stopped.
 * Each side counts its own uses: a limit of 100 means 100 in the shop and 100 on the website.
 */
export async function pushCoupon(couponId: string) {
  const settings = await activeSettings();
  const coupon = await prisma.coupon.findUnique({ where: { id: couponId } });
  if (!coupon) return;
  const found = await wooFetch<{ id: number }[]>(settings, 'GET', `/coupons?code=${encodeURIComponent(coupon.code.toLowerCase())}`);
  const remote = found[0];
  if (!coupon.active) {
    if (remote) await wooFetch(settings, 'DELETE', `/coupons/${remote.id}?force=true`);
    return;
  }
  const payload = {
    code: coupon.code.toLowerCase(),
    discount_type: coupon.type === 'PERCENT' ? 'percent' : 'fixed_cart',
    amount: String(coupon.value),
    minimum_amount: Number(coupon.minTotal) > 0 ? String(coupon.minTotal) : '',
    usage_limit: coupon.maxUses,
    date_expires: coupon.expiresAt ? coupon.expiresAt.toISOString().slice(0, 19) : null,
  };
  if (remote) await wooFetch(settings, 'PUT', `/coupons/${remote.id}`, payload);
  else await wooFetch(settings, 'POST', '/coupons', payload);
}

/** Pull the existing catalogue (names, prices, images, variations, stock) from the website. */
export async function importFromWoo() {
  const settings = await activeSettings();
  const summary = { products: 0, variants: 0, skipped: 0 };

  for (let page = 1; ; page++) {
    const products = await wooFetch<any[]>(settings, 'GET', `/products?per_page=50&page=${page}`);
    if (products.length === 0) break;

    for (const remote of products) {
      if (remote.type !== 'variable') {
        summary.skipped++;
        continue;
      }
      const variations = await wooFetch<any[]>(settings, 'GET', `/products/${remote.id}/variations?per_page=100`);
      const modelCode = String(remote.sku || `WC-${remote.id}`).toUpperCase();
      const price = Number(remote.regular_price || remote.price || variations[0]?.regular_price || variations[0]?.price || 0);
      const data = {
        name: remote.name as string,
        description: String(remote.description ?? '').replace(/<[^>]+>/g, '').trim() || null,
        images: (remote.images ?? []).map((image: { src: string }) => image.src),
        wooId: remote.id as number,
        wooSyncedAt: new Date(),
      };

      await prisma.$transaction(async (tx) => {
        const existing = await tx.product.findFirst({ where: { OR: [{ wooId: remote.id }, { modelCode }] } });
        const product = existing
          ? await tx.product.update({ where: { id: existing.id }, data })
          : await tx.product.create({ data: { ...data, modelCode, price } });

        for (const variation of variations) {
          const color = attribute(variation.attributes ?? [], colorNames, 0);
          const size = attribute(variation.attributes ?? [], sizeNames, 1);
          const sku = String(variation.sku || `${modelCode}-W${variation.id}`);
          const known = await tx.variant.findFirst({
            where: { OR: [{ wooId: variation.id }, { sku }, { productId: product.id, color, size }] },
          });
          if (known) {
            // Stock counted in the shop wins; only link the records.
            if (!known.wooId) await tx.variant.update({ where: { id: known.id }, data: { wooId: variation.id } });
            continue;
          }
          const variantPrice = Number(variation.regular_price || variation.price || price);
          const created = await createVariant(tx, {
              productId: product.id,
              sku,
              color,
              size,
              wooId: variation.id,
              price: variantPrice !== Number(product.price) ? variantPrice : null,
            });
          await moveStock(tx, {
            variantId: created.id,
            delta: Math.max(0, Number(variation.stock_quantity ?? 0)),
            reason: 'WOO_IMPORT',
            skipSync: true,
          });
          summary.variants++;
        }
      });
      summary.products++;
    }
  }
  return summary;
}

export function verifyWebhookSignature(rawBody: Buffer, signature: string | undefined, secret: string) {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const received = Buffer.from(signature, 'base64');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

/** A website order arrived or changed: mirror it and take its pieces out of stock. */
export async function handleOrderWebhook(remote: any) {
  const externalId = `woo:${remote.id}`;
  const existing = await prisma.onlineOrder.findUnique({ where: { externalId } });
  const cancelled = ['cancelled', 'refunded', 'failed'].includes(remote.status);

  if (existing) {
    if (cancelled && ['NEW', 'PREPARING'].includes(existing.status)) {
      await prisma.$transaction((tx) => cancelOnlineOrder(tx, existing.id));
    }
    return;
  }
  if (remote.meta_data?.some((m:{key:string}) => m.key==='_vero_exchange_key')) return;
  if (cancelled || !['processing', 'on-hold', 'pending', 'completed'].includes(remote.status)) return;

  const contact = remote.shipping?.address_1 ? { ...remote.billing, ...remote.shipping } : remote.billing ?? {};
  await prisma.$transaction((tx) =>
    createOnlineOrder(tx, {
      source: 'WOOCOMMERCE',
      externalId,
      externalNumber: String(remote.number ?? remote.id),
      customerName: `${contact.first_name ?? ''} ${contact.last_name ?? ''}`.trim() || 'عميل الموقع',
      phone: remote.billing?.phone || contact.phone || '-',
      address: [contact.address_1, contact.address_2].filter(Boolean).join('، ') || '-',
      city: [contact.city, contact.state].filter(Boolean).join(' - '),
      notes: remote.customer_note,
      shippingFee: Number(remote.shipping_total ?? 0),
      prepaid: Boolean(remote.date_paid) && remote.payment_method !== 'cod',
      items: (remote.line_items ?? []).map((line: any) => ({
        sku: line.sku,
        name: line.name,
        quantity: Number(line.quantity),
        unitPrice: Number(line.price),
      })),
    }),
  );
}

/** Name, description and images edited on the website flow back. Stock does not: the shop count is the truth. */
export async function handleProductWebhook(remote: any) {
  const product = await prisma.product.findUnique({ where: { wooId: Number(remote.id) } });
  if (!product) return;
  await prisma.product.update({
    where: { id: product.id },
    data: {
      name: remote.name ?? product.name,
      ...(typeof remote.description==='string'?{description:remote.description.replace(/<[^>]+>/g,'').trim()||null}:{}),
      images: Array.isArray(remote.images) ? remote.images.map((image: { src: string }) => image.src) : product.images,
    },
  });
}

// The VERO WooCommerce plugin registers the five intermediate/return statuses.
// 'refunded' is reserved for an actual payment refund, not a parcel returned at the door.
export const wooStatus: Record<OrderStatus, string> = {
  NEW: 'processing',
  PREPARING: 'vero-preparing',
  SHIPPED: 'vero-shipped',
  DELIVERED: 'vero-delivered',
  PARTIALLY_RETURNED: 'vero-partial',
  CLOSED: 'completed',
  RETURNED: 'vero-returned',
  CANCELLED: 'cancelled',
};

/** Mirror the stage of a website order back to WooCommerce, with the tracking number as a customer note. */
export async function pushOrderStatus(orderId: string) {
  const order = await prisma.onlineOrder.findUnique({ where: { id: orderId }, include: { items: { select: { variantId: true } }, shipment: { include: { carrier: true } } } });
  const wooOrderId = order?.externalId?.startsWith('woo:') ? order.externalId.slice(4) : null;
  const status = order ? wooStatus[order.status] : undefined;
  if (!order || !wooOrderId || !status) return;
  const settings = await activeSettings();
  const shipment = order.shipment;
  await wooFetch(settings, 'PUT', `/orders/${wooOrderId}`, {
    status,
    ...(order.status === 'CLOSED' ? {meta_data:[{key:'_vero_earned',value:order.pointsEarned}]} : {}),
    ...(order.status === 'SHIPPED' && shipment ? { meta_data: [
      { key: '_vero_carrier', value: shipment.carrier.name },
      { key: '_vero_tracking', value: shipment.trackingNumber || '' },
    ] } : {}),
  });
  // Woo restores its own stock as part of cancelling. A queued stock update
  // may already have published the returned quantity before the status change.
  if (order.status === 'CANCELLED' || order.status === 'RETURNED') {
    for (const id of new Set(order.items.map(item => item.variantId))) {
      if (id) await pushStock(id);
    }
  }
  if (order.status === 'SHIPPED' && order.shipment?.trackingNumber) {
    await wooFetch(settings, 'POST', `/orders/${wooOrderId}/notes`, {
      note: `طلبك خرج مع ${order.shipment.carrier.name}. رقم التتبع: ${order.shipment.trackingNumber}`,
      customer_note: true,
    });
  }
}

/** A single received return is the idempotency boundary, even when the HTTP response is lost. */
export async function pushRefund(returnId: string) {
  const entry = await prisma.onlineReturn.findUniqueOrThrow({
    where: { id: returnId },
    include: { order: { select: { source: true, externalId: true } } },
  });
  const orderId = entry.order.externalId?.match(/^woo:([1-9]\d*)$/)?.[1];
  const amount = Math.round(Number(entry.refund) * 100);
  if (!orderId || entry.order.source !== 'WOOCOMMERCE' || entry.status !== 'RECEIVED' ||
      amount <= 0 || entry.refund.gt(entry.value)) throw new Error('راجع الطلب والمبلغ المسجل للمرتجع');
  const items = (entry.items as { sku: string; quantity: number }[]).map(({ sku, quantity }) => ({ sku, quantity }));
  const result = await wooFetch<{ refund_id: number; amount_cents: number; return_number: number }>(
    await activeSettings(), 'POST', `/orders/${orderId}/vero-refunds/${entry.seq}`,
    { amount_cents: amount, currency: 'EGP', items },
  );
  if (!(result?.refund_id > 0) || result.amount_cents !== amount || result.return_number !== entry.seq) {
    throw new Error('ووردبريس لم يؤكد تسجيل الاسترداد المالي للمرتجع رقم ' + entry.seq);
  }
  return result.refund_id;
}

/** Sync return requests independently. No inventory, financial or fulfillment changes. */
export async function pushReturnRequests(orderId: string) {
  const order = await prisma.onlineOrder.findUnique({
    where: { id: orderId },
    select: {
      externalId: true, source: true,
      returnsLog: { where: { source: 'WEBSITE' }, orderBy: { seq: 'desc' } },
    },
  });
  if (order?.source !== 'WOOCOMMERCE' || !order.externalId?.match(/^woo:\d+$/) || !order.returnsLog.length) return;
  const requests = order.returnsLog.map(row => ({
    number: row.seq, status: row.status, replacement: row.replacement, reason: row.reason, value: Number(row.value), refund: Number(row.refund),
    items: (row.items as { name: string; color: string; size: string; quantity: number }[])
      .map(l => `${l.name} (${l.color} / ${l.size}) × ${l.quantity}`).join('، '),
  }));
  await wooFetch(await activeSettings(), 'PUT', '/orders/' + order.externalId.slice(4), {
    meta_data: [{ key: '_vero_returns', value: requests }],
  });
}

export async function pushExchange(id: string) {
  const entry = await prisma.onlineReturn.findUniqueOrThrow({where:{id},include:{order:true}});
  const parent = entry.order.externalId?.match(/^woo:([1-9]\d*)$/)?.[1];
  if (!parent || !entry.replacementOrderId || entry.status!=='RECEIVED') throw new Error('راجع مرجع الاستبدال');
  const order = await prisma.onlineOrder.findUniqueOrThrow({where:{id:entry.replacementOrderId},include:{items:true}});
  if (order.externalId) return;
  const result = await wooFetch<{number:number;total:number}>(await activeSettings(),'POST',
    `/orders/${parent}/vero-exchanges/${entry.seq}`, {sku:order.items[0].sku,price:Number(order.items[0].unitPrice),
      credit:Number(order.exchangeCredit),shippingFee:Number(order.shippingFee)});
  if (!Number.isSafeInteger(result.number) || result.number<=0 || result.total!==Number(order.total)) throw new Error('راجع رقم وإجمالي طلب الاستبدال');
  await prisma.$transaction(async tx => {
    await tx.onlineOrder.update({where:{id:order.id},data:{externalId:'woo:'+result.number,externalNumber:String(result.number)}});
    await enqueueSync(tx,'PUSH_ORDER',order.id);
    await enqueueSync(tx,'PUSH_RETURNS',entry.orderId);
  });
}
