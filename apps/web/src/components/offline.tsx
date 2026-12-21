'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { SWRConfig, useSWRConfig } from 'swr';
import { CloudCheck, CloudOff, CloudUpload } from 'lucide-react';
import { appUrl, session } from '@/lib/api';
import { QUEUE_EVENT, flushQueue, offlineQueue } from '@/lib/offline';

export const DATA_CACHE_KEY = 'vero.cache';

/**
 * Keep the last data every screen loaded on this device, so the app still shows
 * the catalogue, the open shift and the lists when it is opened with no connection.
 * It is cleared at sign-in and sign-out, so one account never sees another's data.
 */
function SaveLoadedData({ saved }: { saved: Record<string, unknown> }) {
  const { cache } = useSWRConfig();
  useEffect(() => {
    const save = () => {
      // SWR fallback data may not be in the live cache after an offline reload.
      const settled = { ...saved };
      for (const key of cache.keys()) {
        const state = cache.get(key);
        if (state?.data !== undefined) settled[key] = state.data;
      }
      try {
        if (!session.token()) return;
        if (localStorage.getItem('vero.products')) delete settled['/products'];
        window.localStorage.setItem(DATA_CACHE_KEY, JSON.stringify(settled));
      } catch {
        // Storage full or unavailable: the app simply starts without saved data next time.
      }
    };
    const onHide = () => document.visibilityState === 'hidden' && save();
    window.addEventListener('pagehide', save);
    window.addEventListener('offline', save);
    document.addEventListener('visibilitychange', onHide);
    const timer = window.setInterval(save, 15_000);
    return () => {
      window.removeEventListener('pagehide', save);
      window.removeEventListener('offline', save);
      document.removeEventListener('visibilitychange', onHide);
      window.clearInterval(timer);
    };
  }, [cache, saved]);
  return null;
}

export function OfflineSupport({ children, cashier }: { children: ReactNode; cashier: boolean }) {
  const [online, setOnline] = useState(true);
  // Saved data is handed to the screens only after the first paint: the server renders
  // without it, and the first client render has to match the server's exactly.
  const [saved, setSaved] = useState<Record<string, unknown>>({});

  useEffect(() => {
    // The service worker caches the built app; in development it would fight hot reload.
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register(appUrl('/sw.js')).catch(() => {});
    }
    try {
      const stored = JSON.parse(window.localStorage.getItem(DATA_CACHE_KEY) ?? '{}');
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        // POS keeps its own stock snapshot, adjusted immediately after each offline sale.
        const catalogue = localStorage.getItem('vero.products');
        if (catalogue) stored['/products'] = JSON.parse(catalogue);
        setSaved(stored);
      }
    } catch {}
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // Invoices kept on this device are sent from whatever screen is open: at once, the moment the
  // connection returns, and every 20 seconds while any are waiting.
  const [waiting, setWaiting] = useState(0);
  const [refused, setRefused] = useState(0);
  const [blocked, setBlocked] = useState('');
  const [synced, setSynced] = useState(0);
  useEffect(() => {
    const count = () => {
      const queue = offlineQueue.read();
      setWaiting(queue.filter((entry) => !entry.error).length);
      setRefused(queue.filter((entry) => entry.error).length);
    };
    let hide: number | undefined;
    const sync = async () => {
      if (!offlineQueue.read().some((entry) => !entry.error)) return;
      const result = await flushQueue();
      setBlocked(result.blocked ?? '');
      if (result.sent > 0) {
        setSynced(result.sent);
        window.clearTimeout(hide);
        hide = window.setTimeout(() => setSynced(0), 8000);
      }
    };
    count();
    sync();
    window.addEventListener(QUEUE_EVENT, count);
    window.addEventListener('online', sync);
    const timer = window.setInterval(sync, 20_000);
    return () => {
      window.removeEventListener(QUEUE_EVENT, count);
      window.removeEventListener('online', sync);
      window.clearInterval(timer);
      window.clearTimeout(hide);
    };
  }, []);

  return (
    <SWRConfig value={{ fallback: saved }}>
      <div className={cashier ? 'flex h-dvh flex-col' : 'contents'}>
        <SaveLoadedData saved={saved} />
        {!online && (
          <p role="status" className="flex items-center justify-center gap-2 bg-warn px-4 py-1.5 text-center text-sm font-medium text-white print:hidden">
            <CloudOff className="size-4 shrink-0" aria-hidden />
            لا يوجد اتصال. المعروض آخر بيانات تم تحميلها، والكاشير يعمل والفواتير تُحفظ على الجهاز.
          </p>
        )}
        {(waiting > 0 || refused > 0) && (
          <p role="status" className="flex flex-wrap items-center justify-center gap-x-2 bg-denim-deep px-4 py-1.5 text-center text-sm font-medium text-white print:hidden">
            <CloudUpload className="size-4 shrink-0" aria-hidden />
            {waiting > 0 && (
              <span>
                <span className="num">{waiting}</span> فاتورة محفوظة على هذا الجهاز، {online ? (blocked ? `متوقفة: ${blocked}` : 'جارٍ إرسالها إلى السيرفر') : 'وتُرسل تلقائيًا عند عودة الاتصال'}
              </span>
            )}
            {refused > 0 && (
              <span>
                <span className="num">{refused}</span> فاتورة رفضها السيرفر، راجعها من شاشة الكاشير
              </span>
            )}
          </p>
        )}
        {synced > 0 && waiting === 0 && (
          <p role="status" className="flex items-center justify-center gap-2 bg-ok px-4 py-1.5 text-center text-sm font-medium text-white print:hidden">
            <CloudCheck className="size-4 shrink-0" aria-hidden />
            <span>
              تمت مزامنة <span className="num">{synced}</span> فاتورة مع السيرفر
            </span>
          </p>
        )}
        {children}
      </div>
    </SWRConfig>
  );
}
