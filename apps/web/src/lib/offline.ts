import { ApiError, api } from './api';
import type { Sale } from './types';

const KEY = 'vero.offlineSales';
const SYNCED_KEY = 'vero.lastSync';
/** Fired on this window whenever the saved invoices change, so every screen showing them stays right. */
export const QUEUE_EVENT = 'vero:queue';

export interface QueuedSale {
  clientRef: string;
  body: Record<string, unknown>;
  total: number;
  queuedAt: string;
  /** Set when the server refused the sale (for example a coupon that ran out meanwhile). */
  error?: string;
}

function read(): QueuedSale[] {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
}

function write(queue: QueuedSale[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(queue));
  } catch {
    // Without storage the sale cannot be kept; the cashier is told by the caller.
  }
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

/** Sales rung up while the server was unreachable, kept on this device until they can be sent. */
export const offlineQueue = {
  read,
  /** The time of sale travels with the invoice, so it lands on the right day and hour however late it is sent. */
  add: (entry: QueuedSale) => write([...read(), { ...entry, body: { soldAt: entry.queuedAt, ...entry.body } }]),
  remove: (clientRef: string) => write(read().filter((entry) => entry.clientRef !== clientRef)),
  /** Give refused invoices another go, after whatever stopped them was put right. */
  retry: () => write(read().map(({ error: _error, ...entry }) => entry)),
  lastSync: () => window.localStorage.getItem(SYNCED_KEY),
};

export interface FlushResult {
  sent: number;
  queue: QueuedSale[];
  /** Why sending stopped with invoices still waiting, when it was not the connection. */
  blocked?: string;
}

async function send(): Promise<FlushResult> {
  let sent = 0;
  let blocked: string | undefined;
  for (const entry of read()) {
    if (entry.error) continue;
    try {
      await api<Sale>('/sales', { body: entry.body });
      offlineQueue.remove(entry.clientRef);
      sent++;
    } catch (error) {
      // No connection, or the sign-in ran out: nothing wrong with the invoice, it waits.
      if (error instanceof ApiError && (error.status === 0 || error.status === 401)) break;
      // No open shift on the server: every invoice would be refused the same way, so they all wait for the shift.
      if (error instanceof ApiError && error.status === 409 && error.message.includes('الوردية')) {
        blocked = error.message;
        break;
      }
      write(read().map((queued) => (queued.clientRef === entry.clientRef ? { ...queued, error: error instanceof Error ? error.message : 'رُفضت' } : queued)));
    }
  }
  if (sent > 0) {
    try {
      window.localStorage.setItem(SYNCED_KEY, new Date().toISOString());
    } catch {}
  }
  return { sent, queue: read(), blocked };
}

let running: Promise<FlushResult> | null = null;

/**
 * Try to send every queued sale. The server ignores a clientRef it has already saved, so sending
 * twice is safe; still, one run at a time on this device, and one tab at a time where the browser can say so.
 */
export function flushQueue(): Promise<FlushResult> {
  if (running) return running;
  const work = typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('vero-offline-sync', send) : send();
  running = Promise.resolve(work).finally(() => {
    running = null;
  });
  return running;
}
