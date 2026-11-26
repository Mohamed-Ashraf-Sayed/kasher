'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { SWRConfig, type Cache } from 'swr';
import { CloudOff } from 'lucide-react';

export const DATA_CACHE_KEY = 'vero.cache';

/**
 * Keep the last data every screen loaded on this device, so the app still shows
 * the catalogue, the open shift and the lists when it is opened with no connection.
 * It is cleared at sign-in and sign-out, so one account never sees another's data.
 */
function savedDataProvider(): Cache {
  let entries: [string, unknown][] = [];
  try {
    entries = JSON.parse(window.localStorage.getItem(DATA_CACHE_KEY) ?? '[]');
  } catch {}
  const map = new Map<string, unknown>(entries);
  const save = () => {
    try {
      // Only finished requests are worth keeping; errors and in-flight state are not.
      const settled = [...map.entries()].filter(([, state]) => (state as { data?: unknown })?.data !== undefined && !(state as { error?: unknown }).error);
      window.localStorage.setItem(DATA_CACHE_KEY, JSON.stringify(settled.map(([key, state]) => [key, { data: (state as { data: unknown }).data }])));
    } catch {
      // Storage full or unavailable: the app simply starts without saved data next time.
    }
  };
  window.addEventListener('beforeunload', save);
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && save());
  window.setInterval(save, 30_000);
  return map as Cache;
}

export function OfflineSupport({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    // The service worker caches the built app; in development it would fight hot reload.
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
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
    <SWRConfig value={{ provider: typeof window === 'undefined' ? undefined : savedDataProvider }}>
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
