import type { Tx } from '../db.js';
import { HttpError, money } from './http.js';

type Priced = { price: unknown; product: { price: unknown; salePrice: unknown } };

/** What a piece sells for right now: its own price, else the model's promo price, else the model's price. */
export const priceOf = (variant: Priced) => Number(variant.price ?? variant.product.salePrice ?? variant.product.price);

/** Work out what a coupon takes off. Throws with the reason when it cannot be used. */
export async function couponDiscount(tx: Tx, code: string, subtotal: number) {
  await tx.$queryRaw`SELECT id FROM "Coupon" WHERE code = ${code.trim().toUpperCase()} FOR UPDATE`;
  const coupon = await tx.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
  if (!coupon || !coupon.active) throw new HttpError(400, 'الكوبون ده مش موجود');
  if (coupon.expiresAt && coupon.expiresAt < new Date()) throw new HttpError(400, 'الكوبون ده انتهى');
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) throw new HttpError(400, 'الكوبون ده اتستخدم العدد المسموح');
  if (subtotal < Number(coupon.minTotal)) {
    throw new HttpError(400, `الكوبون بيشتغل على فاتورة ${Number(coupon.minTotal)} ج.م أو أكتر`);
  }
  const amount = coupon.type === 'PERCENT' ? (subtotal * Number(coupon.value)) / 100 : Number(coupon.value);
  return { coupon, amount: money(Math.min(amount, subtotal)) };
}

/** Egyptian mobile numbers arrive as 010…, +2010…, 0020 10…: keep one canonical form. */
export function normalizePhone(raw?: string | null) {
  const digits = (raw ?? '').replace(/\D/g, '').replace(/^00/, '').replace(/^20(?=1\d{9}$)/, '0');
  return digits.length >= 8 ? digits : null;
}

/** Find or create the customer behind a phone number. Returns null when no usable phone was given. */
export async function upsertCustomer(tx: Tx, name?: string | null, phone?: string | null) {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const cleanName = name?.trim();
  const customer = await tx.customer.upsert({
    where: { phone: normalized },
    create: { phone: normalized, name: cleanName || 'عميل' },
    update: cleanName ? { name: cleanName } : {},
  });
  return customer;
}
