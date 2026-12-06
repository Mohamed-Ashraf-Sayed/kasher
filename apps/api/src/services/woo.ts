import crypto from 'node:crypto';
import { prisma } from '../db.js';
import { HttpError } from '../lib/http.js';
import { getSetting, type WooSettings } from '../lib/settings.js';
import { createVariant, moveStock } from '../lib/stock.js';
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

async function wooFetch<T>(settings: WooSettings, method: string, path: string, body?: unknown): Promise<T> {
  const base = settings.url.replace(/\/+$/, '');
  const auth = Buffer.from(`${settings.consumerKey}:${settings.consumerSecret}`).toString('base64');
  const response = await fetch(`${base}/wp-json/wc/v3${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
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
  const product = await prisma.product.findUnique({ where: { id: productId }, include: { variants: true } });
  if (!product) return;

  const payload: Record<string, unknown> = {
    name: product.name,
    type: 'variable',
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
  await prisma.product.update({
    where: { id: product.id },
    data: { wooId, ...(imagesSent && remote.images?.length ? { images: remote.images.map((image) => image.src) } : {}) },
  });

  for (let start = 0; start < product.variants.length; start += 50) {
    const chunk = product.variants.slice(start, start + 50);
    const result = await wooFetch<{ create?: any[] }>(settings, 'POST', `/products/${wooId}/variations/batch`, {
      create: chunk.filter((v) => !v.wooId).map((v) => variationPayload(v, product.price, product.salePrice, product.webPrice)),
      update: chunk.filter((v) => v.wooId).map((v) => ({ id: v.wooId, ...variationPayload(v, product.price, product.salePrice, product.webPrice) })),
    });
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
      images: Array.isArray(remote.images) ? remote.images.map((image: { src: string }) => image.src) : product.images,
    },
  });
}

const wooStatus: Partial<Record<string, string>> = {
  SHIPPED: 'completed',
  DELIVERED: 'completed',
  CLOSED: 'completed',
  PARTIALLY_RETURNED: 'completed',
  RETURNED: 'refunded',
  CANCELLED: 'cancelled',
};

/** Mirror the stage of a website order back to WooCommerce, with the tracking number as a customer note. */
export async function pushOrderStatus(orderId: string) {
  const order = await prisma.onlineOrder.findUnique({ where: { id: orderId }, include: { shipment: { include: { carrier: true } } } });
  const wooOrderId = order?.externalId?.startsWith('woo:') ? order.externalId.slice(4) : null;
  const status = order ? wooStatus[order.status] : undefined;
  if (!order || !wooOrderId || !status) return;
  const settings = await activeSettings();
  await wooFetch(settings, 'PUT', `/orders/${wooOrderId}`, { status });
  if (order.status === 'SHIPPED' && order.shipment?.trackingNumber) {
    await wooFetch(settings, 'POST', `/orders/${wooOrderId}/notes`, {
      note: `طلبك خرج مع ${order.shipment.carrier.name}. رقم التتبع: ${order.shipment.trackingNumber}`,
      customer_note: true,
    });
  }
}
