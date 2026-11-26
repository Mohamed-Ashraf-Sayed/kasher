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
};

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

export const sum = <T,>(items: T[], pick: (item: T) => number) => items.reduce((total, item) => total + pick(item), 0);
