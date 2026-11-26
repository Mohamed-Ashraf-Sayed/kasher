'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { SWRConfig, useSWRConfig } from 'swr';
import { CloudOff } from 'lucide-react';

export const DATA_CACHE_KEY = 'vero.cache';

/**
 * Keep the last data every screen loaded on this device, so the app still shows
 * the catalogue, the open shift and the lists when it is opened with no connection.
 * It is cleared at sign-in and sign-out, so one account never sees another's data.
 */
function SaveLoadedData() {
  const { cache } = useSWRConfig();
  useEffect(() => {
    const save = () => {
      const settled: Record<string, unknown> = {};
      for (const key of cache.keys()) {
        const state = cache.get(key);
        // Only finished requests are worth keeping; errors and in-flight state are not.
        if (state?.data !== undefined && !state.error) settled[key] = state.data;
      }
      try {
        window.localStorage.setItem(DATA_CACHE_KEY, JSON.stringify(settled));
      } catch {
        // Storage full or unavailable: the app simply starts without saved data next time.
      }
    };
    const onHide = () => document.visibilityState === 'hidden' && save();
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', onHide);
    const timer = window.setInterval(save, 15_000);
    return () => {
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', onHide);
      window.clearInterval(timer);
    };
  }, [cache]);
  return null;
}

export function OfflineSupport({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(true);
  // Saved data is handed to the screens only after the first paint: the server renders
  // without it, and the first client render has to match the server's exactly.
  const [saved, setSaved] = useState<Record<string, unknown>>({});

  useEffect(() => {
    // The service worker caches the built app; in development it would fight hot reload.
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    try {
      const stored = JSON.parse(window.localStorage.getItem(DATA_CACHE_KEY) ?? '{}');
      if (stored && !Array.isArray(stored)) setSaved(stored);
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

  return (
    <SWRConfig value={{ fallback: saved }}>
      <SaveLoadedData />
      {!online && (
        <p role="status" className="flex items-center justify-center gap-2 bg-warn px-4 py-1.5 text-center text-sm font-medium text-white print:hidden">
          <CloudOff className="size-4 shrink-0" aria-hidden />
          مفيش اتصال. البيانات اللي قدامك آخر حاجة اتحمّلت، والكاشير شغال والفواتير هتتبعت لما النت يرجع.
        </p>
      )}
      {children}
    </SWRConfig>
  );
}
