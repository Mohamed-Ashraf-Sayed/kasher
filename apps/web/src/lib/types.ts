export type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'STOCK';

/** Mirrors the capability table in the API (apps/api/src/lib/auth.ts). */
export type Capability = 'sell' | 'catalog' | 'purchasing' | 'reports' | 'shipping' | 'treasury' | 'settings' | 'unlimited' | 'cost';

export interface User {
  id: string;
  name: string;
  role: Role;
  avatarUrl?: string | null;
  capabilities: Capability[];
}

export const roleLabels: Record<Role, string> = {
  ADMIN: 'صاحب المحل',
  MANAGER: 'مدير',
  CASHIER: 'كاشير',
  STOCK: 'مسؤول الجرد',
};

export interface Variant {
  id: string;
  productId: string;
  sku: string;
  barcode: string | null;
  color: string;
  colorHex: string | null;
  size: string;
  price: string | null;
  quantity: number;
  wooId: number | null;
}

export interface Product {
  id: string;
  modelCode: string;
  name: string;
  description: string | null;
  /** The classification; `parent` is its section. A model filed straight under a section has no parent. */
  /** `path` is every level from the section down, joined with « / ». */
  category: { id: string; name: string; path: string; parent: { id: string; name: string } | null } | null;
  price: string;
  salePrice: string | null;
  costPrice: string | null;
  /** Website price when it differs from the shop. */
  webPrice?: string | null;
  brand: string | null;
  season: string | null;
  /** Reorder when a piece drops to this many; null uses the shop-wide level. */
  reorderLevel: number | null;
  images: string[];
  colorImages?: Record<string, string>;
  wooId: number | null;
  wooSyncedAt: string | null;
  variants: Variant[];
}

/** CREDIT is "on the customer's account": owed, or paid out of credit they hold (a deposit). */
export type PaymentMethod = 'CASH' | 'CARD' | 'WALLET' | 'INSTAPAY' | 'CREDIT';
export type MoneyMethod = Exclude<PaymentMethod, 'CREDIT'>;

export interface SaleItem {
  id: string;
  name: string;
  sku: string;
  color: string;
  size: string;
  unitPrice: string;
  /** Price before a discount on this line, when one was given. */
  listPrice: string | null;
  quantity: number;
  returnedQty: number;
}

export interface ReturnedPiece {
  name: string;
  color: string;
  size: string;
  quantity: number;
  value: number;
}

export interface Sale {
  id: string;
  seq: number;
  subtotal: string;
  discount: string;
  total: string;
  vat: string;
  paid: string;
  paymentMethod: PaymentMethod;
  couponCode: string | null;
  exchangeCredit: string;
  exchangeOfId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  createdAt: string;
  cashier: { name: string };
  seller?: { name: string } | null;
  /** How the invoice was settled; more than one row when it was split. */
  payments?: { method: PaymentMethod; amount: string }[];
  pointsRedeemed?: number;
  pointsDiscount?: string;
  pointsEarned?: number;
  /** Returns taken on this invoice so far, oldest first. */
  returns?: { id: string; amount: string; method: PaymentMethod; reason: string | null; pieces: number; items?: ReturnedPiece[] | null; createdAt: string; exchangeSale?: { id: string; seq: number } | null }[];
  /** On an exchange invoice: what the customer handed back, and the difference refunded to them (zero when none). */
  tookBack?: { id: string; createdAt: string; amount: string; method: PaymentMethod; reason: string | null; pieces: number; items?: ReturnedPiece[] | null; sale: { id: string; seq: number; createdAt: string } } | null;
  items: SaleItem[];
}

export type OrderStatus =
  | 'NEW'
  | 'PREPARING'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CLOSED'
  | 'PARTIALLY_RETURNED'
  | 'RETURNED'
  | 'CANCELLED';

export interface OrderItem {
  extraCents?: number;
  id: string;
  name: string;
  sku: string;
  color: string;
  size: string;
  unitPrice: string;
  quantity: number;
  returnedQty: number;
}

export interface OnlineOrder {
  couponCode?: string | null;
  couponDiscount?: string;
  pointsRedeemed?: number;
  pointsDiscount?: string;
  pointsEarned?: number;
  id: string;
  seq: number;
  source: 'WOOCOMMERCE' | 'API' | 'MANUAL';
  externalNumber: string | null;
  customerName: string;
  phone: string;
  address: string;
  city: string | null;
  notes: string | null;
  subtotal: string;
  shippingFee: string;
  total: string;
  prepaid: boolean;
  exchangeOfId: string | null;
  exchangeCredit: string;
  refunds: { id: string; amount: string; shippingCost: string }[];
  status: OrderStatus;
  shippedAt: string | null;
  deliveredAt: string | null;
  returnDeadline: string | null;
  closedAt: string | null;
  createdAt: string;
  items: OrderItem[];
  shipment: {
    trackingNumber: string | null;
    fee: string;
    codAmount: string;
    settlementId: string | null;
    remitted: string;
    deducted: string;
    carrier: { id: string; name: string; trackingUrlTemplate: string | null };
  } | null;
}

export interface Carrier {
  demoShipping?: boolean;
  id: string;
  name: string;
  code: string;
  adapter: 'MANUAL' | 'URGENT' | 'JNT';
  active: boolean;
  defaultFee: string;
  phone: string | null;
  trackingUrlTemplate: string | null;
  apiBaseUrl: string | null;
  credentials: Record<string, string> | null;
  notes: string | null;
  _count: { shipments: number };
  due: { count: number; collected: number; fees: number; remaining: number; deducted: number; remitted: number };
}

export interface StoreSettings {
  name: string;
  phone: string;
  address: string;
  returnDays: number;
  lowStockThreshold: number;
  taxNumber: string;
  vatPercent: number;
  monthlyTarget: number;
  fastSellPieces?: number;
  lowModelPieces?: number;
  staleDays?: number;
  /** Link behind the QR code on the receipt (Facebook page, Instagram, the website). */
  socialUrl?: string;
  /** The words beside that QR code. */
  socialLabel?: string;
  /** Return and exchange policy printed at the bottom of the receipt; empty uses the return days. */
  receiptNote?: string;
  /** The name in large letters at the top of the receipt; empty uses the shop's name. */
  receiptTitle?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  notes: string | null;
  /** What they owe the shop; negative when the shop holds credit for them. */
  balance?: number;
  creditLimit?: number | null;
  points?: number;
  lifetimePoints?: number;
  tier?: string;
}

export interface Account {
  id: string;
  name: string;
  type: 'SAFE' | 'BANK' | 'WALLET';
  active: boolean;
  /** Hidden from accounts that do not run the treasury. */
  openingBalance: number | null;
  balance: number | null;
}

export interface AccountsResponse {
  accounts: Account[];
  mapping: { safe: string | null; CARD: string | null; WALLET: string | null; INSTAPAY: string | null };
}

export interface StatementRow {
  date: string;
  kind: string;
  label: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface Statement {
  opening: number;
  rows: StatementRow[];
  closing: number;
  totals: { debit: number; credit: number };
}

export interface LoyaltySettings {
  enabled: boolean;
  spendPerPoint: number;
  pointValue: number;
  minRedeem: number;
  maxRedeemPercent: number;
  welcomePoints: number;
  tiers: { name: string; minPoints: number; multiplier: number }[];
}

export interface ReturnSettings {
  exchangeDays: number;
  refundAllowed: boolean;
  refundDays: number;
  discountedReturnable: boolean;
}

export interface PermissionSettings {
  cashierMaxDiscountPercent: number;
  cashierCanRefund: boolean;
  cashierCanCancelOrders: boolean;
}
