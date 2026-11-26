import { ApiError, api } from './api';
import type { Sale } from './types';

const KEY = 'vero.offlineSales';

export interface QueuedSale {
  clientRef: string;
  body: Record<string, unknown>;
  total: number;
  queuedAt: string;
  /** Set when the server refused the sale (for example the piece sold out meanwhile). */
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
}

/** Sales rung up while the server was unreachable, kept on this device until they can be sent. */
export const offlineQueue = {
  read,
  add: (entry: QueuedSale) => write([...read(), entry]),
  remove: (clientRef: string) => write(read().filter((entry) => entry.clientRef !== clientRef)),
};

/**
 * Try to send every queued sale. The server ignores a clientRef it has already saved,
 * so sending twice is safe. Stops at the first network failure.
 */
export async function flushQueue() {
  let sent = 0;
  for (const entry of read()) {
    if (entry.error) continue;
    try {
      await api<Sale>('/sales', { body: entry.body });
      offlineQueue.remove(entry.clientRef);
      sent++;
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) break;
      write(read().map((queued) => (queued.clientRef === entry.clientRef ? { ...queued, error: error instanceof Error ? error.message : 'اترفضت' } : queued)));
    }
  }
  return { sent, queue: read() };
}
