export type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'STOCK';

/** Mirrors the capability table in the API (apps/api/src/lib/auth.ts). */
export type Capability = 'sell' | 'catalog' | 'purchasing' | 'reports' | 'shipping' | 'settings' | 'unlimited' | 'cost';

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
  STOCK: 'أمين مخزن',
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
  category: { id: string; name: string } | null;
  price: string;
  salePrice: string | null;
  costPrice: string | null;
  images: string[];
  wooId: number | null;
  wooSyncedAt: string | null;
  variants: Variant[];
}

export type PaymentMethod = 'CASH' | 'CARD' | 'WALLET' | 'INSTAPAY';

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
    carrier: { id: string; name: string; trackingUrlTemplate: string | null };
  } | null;
}

export interface Carrier {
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
  due: { count: number; collected: number; fees: number };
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
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  notes: string | null;
}

export interface PermissionSettings {
  cashierMaxDiscountPercent: number;
  cashierCanRefund: boolean;
  cashierCanCancelOrders: boolean;
}
