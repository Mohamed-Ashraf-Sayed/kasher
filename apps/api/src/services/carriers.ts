import type { Carrier, CarrierAdapter, OnlineOrder } from '@prisma/client';
import { HttpError } from '../lib/http.js';

interface ShipmentRequest {
  carrier: Carrier;
  order: OnlineOrder;
  /** Tracking number typed by staff (from the carrier's own portal or waybill). */
  trackingNumber?: string;
}

interface ShipmentResult {
  trackingNumber: string | null;
}

type Adapter = (request: ShipmentRequest) => Promise<ShipmentResult>;

const manual: Adapter = async ({ trackingNumber }) => ({ trackingNumber: trackingNumber || null });

/**
 * Automatic waybill creation needs each carrier's merchant API documentation and credentials.
 * Until those are supplied, URGENT and J&T work like any manual carrier; once an API base URL
 * is saved for the carrier we refuse instead of silently pretending a waybill was created.
 */
const awaitingApi =
  (label: string): Adapter =>
  async (request) => {
    if (request.carrier.apiBaseUrl && !request.trackingNumber) {
      throw new HttpError(501, `إنشاء البوليصة آليًا مع ${label} لسه متفعّلش — اكتب رقم التتبع يدويًا`);
    }
    return manual(request);
  };

const adapters: Record<CarrierAdapter, Adapter> = {
  MANUAL: manual,
  URGENT: awaitingApi('Urgent'),
  JNT: awaitingApi('J&T'),
};

// Never infer a simulated shipment just from missing merchant credentials.
export function demoShipping(adapter: CarrierAdapter) {
  return process.env.VERO_DEMO_SHIPPING === '1' && process.env.NODE_ENV !== 'production' &&
    (process.env.DATABASE_URL?.endsWith('/vero_shop_demo') || process.env.DATABASE_URL?.includes('_test')) &&
    ['URGENT','JNT'].includes(adapter);
}

export async function createShipment(request: ShipmentRequest): Promise<ShipmentResult> {
  const { carrier, order, trackingNumber } = request;
  if (demoShipping(carrier.adapter) && !trackingNumber?.trim()) {
    const prefix = carrier.adapter === 'JNT' ? 'JNT' : 'URG';
    return { trackingNumber: 'DEMO-' + prefix + '-' + String(order.seq).padStart(7,'0') };
  }
  return adapters[carrier.adapter](request);
}

export function trackingLink(template?: string | null, tracking?: string | null) {
  if (!template?.includes('{tracking}') || !tracking || tracking.startsWith('DEMO-')) return null;
  try {
    const url = new URL(template.replace('{tracking}',encodeURIComponent(tracking)));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
