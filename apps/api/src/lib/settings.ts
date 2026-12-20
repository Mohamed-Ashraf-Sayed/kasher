import { prisma } from '../db.js';

export interface StoreSettings {
  name: string;
  phone: string;
  address: string;
  returnDays: number;
  lowStockThreshold: number;
  /** Tax registration number printed on receipts. */
  taxNumber: string;
  /** VAT rate already included in shelf prices. 0 turns VAT off. */
  vatPercent: number;
  /** Sales the shop aims for each month, shop and online together. */
  monthlyTarget: number;
  /** Link behind the QR code on the receipt, and the words beside it. */
  socialUrl?: string;
  socialLabel?: string;
  /** Return policy line printed on the receipt; empty uses the return days. */
  receiptNote?: string;
  /** The name in large letters at the top of the receipt; empty uses the shop's name. */
  receiptTitle?: string;
  /** Alerts: a model selling this many pieces in one day is in demand. */
  fastSellPieces?: number;
  /** Alerts: a model with this many pieces left, all sizes together, is running out. */
  lowModelPieces?: number;
  /** Alerts: a model in stock with no sale for this many days is not moving. */
  staleDays?: number;
}

/** What a cashier may do. Admins are never limited. */
export interface PermissionSettings {
  cashierMaxDiscountPercent: number;
  cashierCanRefund: boolean;
  cashierCanCancelOrders: boolean;
}

/** The shop's own terms for taking pieces back at the till. A manager's account is not held to them. */
export interface ReturnSettings {
  /** Days after the sale in which a piece can be swapped for another. 0 closes exchanges. */
  exchangeDays: number;
  /** Whether money is handed back at all; off means exchange only. */
  refundAllowed: boolean;
  /** Days after the sale in which money is handed back. */
  refundDays: number;
  /** Whether pieces sold with a discount can come back. */
  discountedReturnable: boolean;
}

/** WhatsApp message texts. {name} {number} {total} {tracking} {carrier} are filled in per order. */
export interface MessageSettings {
  shipped: string;
  delivered: string;
}

/** Loyalty points: earned on what a known customer spends, and spent as money off a later invoice. */
export interface LoyaltySettings {
  enabled: boolean;
  /** Pounds spent to earn one point. */
  spendPerPoint: number;
  /** What one point is worth in pounds when redeemed. */
  pointValue: number;
  /** Fewest points that can be redeemed at once. */
  minRedeem: number;
  /** The most of one invoice that points may pay for, in percent. */
  maxRedeemPercent: number;
  /** Points given once, on a customer's first invoice. */
  welcomePoints: number;
  /** Levels by lifetime points, lowest first; a level multiplies what its customers earn. */
  tiers: LoyaltyTier[];
}

export interface LoyaltyTier {
  name: string;
  minPoints: number;
  multiplier: number;
}

/** Which account money lands in for each way of paying that is not cash, and which account is the main safe. */
export interface AccountSettings {
  safe: string | null;
  CARD: string | null;
  WALLET: string | null;
  INSTAPAY: string | null;
}

export interface WooSettings {
  enabled: boolean;
  url: string;
  consumerKey: string;
  consumerSecret: string;
  webhookSecret: string;
}

export interface AttendanceSettings {
  /** Serial numbers of the fingerprint devices allowed to send punches. */
  deviceSerials: string[];
  /** Minutes after the start of work before an arrival counts as late. */
  graceMinutes: number;
}

/** The picture of a model wearing the outfit a customer put together on the shop's touch screen. */
export interface TryOnSettings {
  enabled: boolean;
  /** The shop's own key at the image service; each new picture is charged to it. */
  apiKey: string;
  model: string;
  figure: 'man' | 'woman';
  /** New pictures allowed in one day. A set already pictured is served from the saved copy and is not counted. */
  dailyLimit: number;
}

const defaults = {
  store: { name: 'VERO', phone: '01006000675', receiptNote: 'الاستبدال والاسترجاع خلال 14 يومًا', address: '', returnDays: 14, lowStockThreshold: 2, taxNumber: '', vatPercent: 0, monthlyTarget: 100000, fastSellPieces: 5, lowModelPieces: 5, staleDays: 15 } as StoreSettings,
  permissions: { cashierMaxDiscountPercent: 10, cashierCanRefund: true, cashierCanCancelOrders: false } as PermissionSettings,
  returns: { exchangeDays: 14, refundAllowed: true, refundDays: 14, discountedReturnable: true } as ReturnSettings,
  messages: {
    shipped: 'أهلاً {name}، طلبك رقم {number} من VERO خرج مع {carrier}. رقم التتبع: {tracking}. الإجمالي {total} ج.م.',
    delivered: 'أهلاً {name}، نتمنى طلبك من VERO يكون عجبك. لو محتاج استبدال أو استرجاع كلّمنا خلال فترة المرتجع.',
  } as MessageSettings,
  loyalty: {
    enabled: false,
    spendPerPoint: 100,
    pointValue: 1,
    minRedeem: 20,
    maxRedeemPercent: 50,
    welcomePoints: 0,
    tiers: [
      { name: 'برونزي', minPoints: 0, multiplier: 1 },
      { name: 'فضي', minPoints: 150, multiplier: 1.25 },
      { name: 'ذهبي', minPoints: 500, multiplier: 1.5 },
    ],
  } as LoyaltySettings,
  accounts: { safe: null, CARD: null, WALLET: null, INSTAPAY: null } as AccountSettings,
  attendance: { deviceSerials: [], graceMinutes: 10 } as AttendanceSettings,
  tryon: { enabled: false, apiKey: '', model: 'gemini-nano-banana-2.1', figure: 'man', dailyLimit: 100 } as TryOnSettings,
  woo: { enabled: false, url: '', consumerKey: '', consumerSecret: '', webhookSecret: '' } as WooSettings,
};

type SettingKey = keyof typeof defaults;

export async function getSetting<K extends SettingKey>(key: K): Promise<(typeof defaults)[K]> {
  const row = await prisma.setting.findUnique({ where: { key } });
  const saved = (row?.value ?? {}) as { receiptRevision?: number };
  // Upgrade old printed contact/policy without changing any other setting or future edits.
  const updated = key === 'store' && !saved.receiptRevision
    ? { phone: defaults.store.phone, receiptNote: defaults.store.receiptNote }
    : {};
  const result = { ...defaults[key], ...saved, ...updated };
  if (key === 'store') {
    const store = result as StoreSettings;
    const oldBrand = /^(?:[FV]ERO(?: STORE)?(?: *\| *فيرو ستور)?|فيرو ستور)$/i;
    if (oldBrand.test(store.name?.trim())) store.name = 'VERO';
    if (store.receiptTitle && oldBrand.test(store.receiptTitle.trim())) store.receiptTitle = 'VERO';
  }
  if (key === 'messages') {
    const messages = result as typeof defaults.messages;
    for (const field of ['shipped', 'delivered'] as const) {
      messages[field] = messages[field].replace(/FERO STORE|فيرو ستور/gi, 'VERO');
    }
  }
  return result;
}

export async function setSetting<K extends SettingKey>(key: K, value: (typeof defaults)[K]) {
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: value as object },
    update: { value: value as object },
  });
}
