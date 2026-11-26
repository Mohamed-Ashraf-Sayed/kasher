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

export const createShipment = (request: ShipmentRequest) => adapters[request.carrier.adapter](request);
