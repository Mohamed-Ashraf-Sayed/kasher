import type { OrderStatus, PaymentMethod } from './types';

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const num = (value: number | string) => numberFormat.format(Number(value));
export const egp = (value: number | string) => `${num(value)} ج.م`;

export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' }).format(new Date(iso));

export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );

export const weekday = (iso: string) => new Intl.DateTimeFormat('ar-EG', { weekday: 'short' }).format(new Date(iso));

export const saleNumber = (seq: number) => `F-${String(seq).padStart(5, '0')}`;
export const orderNumber = (seq: number) => `W-${String(seq).padStart(5, '0')}`;

export const paymentLabels: Record<PaymentMethod, string> = {
  CASH: 'كاش',
  CARD: 'فيزا',
  WALLET: 'محفظة',
  INSTAPAY: 'إنستاباي',
  CREDIT: 'على الحساب',
};

export const accountTypeLabels = { SAFE: 'خزنة', BANK: 'بنك', WALLET: 'محفظة' } as const;

export const statusLabels: Record<OrderStatus, string> = {
  NEW: 'جديد',
  PREPARING: 'بيتجهّز',
  SHIPPED: 'مع شركة الشحن',
  DELIVERED: 'في فترة المرتجع',
  PARTIALLY_RETURNED: 'رجع جزء منه',
  CLOSED: 'مقفول',
  RETURNED: 'مرتجع كامل',
  CANCELLED: 'ملغي',
};

/** Whole days left until a deadline (0 when it has passed). */
export const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

/** Arabic counted noun for days: يوم / يومين / 3 أيام / 11 يوم. */
export function daysText(days: number) {
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومين';
  if (days >= 3 && days <= 10) return `${days} أيام`;
  return `${days} يوم`;
}

/** What a model sells for right now: its promo price when one is set. */
export const priceNow = (product: { price: string; salePrice: string | null }) => Number(product.salePrice ?? product.price);

/** wa.me wants the number in international form without the plus sign. */
export const whatsappLink = (phone: string, text: string) =>
  `https://wa.me/${phone.replace(/\D/g, '').replace(/^0(?=1)/, '20')}?text=${encodeURIComponent(text)}`;

export const todayIso = () => new Date().toLocaleDateString('en-CA');
export const daysAgoIso = (days: number) => new Date(Date.now() - days * 86_400_000).toLocaleDateString('en-CA');

export const sum = <T,>(items: T[], pick: (item: T) => number) => items.reduce((total, item) => total + pick(item), 0);

/**
 * A fresh UUID. `crypto.randomUUID` exists only on localhost and https, so on a till that opens the system
 * by its network address the same random bytes are laid out as a UUID by hand.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The shop's name: Latin for the wordmark, Arabic under it. Settings hold both as "LATIN | عربي". */
export const BRAND = 'FERO STORE';
export const BRAND_AR = 'فيرو ستور';
export const SHOP_NAME = `${BRAND} | ${BRAND_AR}`;

/** Split a shop name written as "LATIN | عربي" into its headline and the line under it. */
export function shopNameParts(name?: string | null): [string, string] {
  const [main, ...rest] = (name?.trim() || SHOP_NAME).split('|').map((part) => part.trim());
  return [main, rest.join(' ').trim()];
}
