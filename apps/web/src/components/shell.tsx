'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import { Boxes, LayoutDashboard, LogOut, PackageCheck, Receipt, ScanBarcode, Settings, Truck, Wallet } from 'lucide-react';
import { fetcher, session } from '@/lib/api';
import type { User } from '@/lib/types';
import { ToastProvider, Wordmark, cx } from './ui';

// Before the saved session is read (first paint) everyone is a signed-out cashier; requests then send them to /login.
const guest: User = { id: '', name: '', role: 'CASHIER' };
const UserContext = createContext<User>(guest);
export const useUser = () => useContext(UserContext);

const nav = [
  { href: '/', label: 'النهارده', short: 'النهارده', icon: LayoutDashboard },
  { href: '/pos', label: 'الكاشير', short: 'الكاشير', icon: ScanBarcode },
  { href: '/products', label: 'الموديلات والجرد', short: 'الموديلات', icon: Boxes },
  { href: '/orders', label: 'طلبات الأونلاين', short: 'الطلبات', icon: PackageCheck, badge: true },
  { href: '/sales', label: 'الفواتير', short: 'الفواتير', icon: Receipt },
  { href: '/shift', label: 'الوردية والتقارير', short: 'الوردية', icon: Wallet },
  { href: '/shipping', label: 'شركات الشحن', short: 'الشحن', icon: Truck },
  { href: '/settings', label: 'الإعدادات والربط', short: 'الإعدادات', icon: Settings, adminOnly: true },
];

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User>(guest);

  useEffect(() => {
    const saved = session.user();
    if (!saved || !session.token()) router.replace('/login');
    else setUser(saved);
  }, [router]);

  const { data: counts } = useSWR<Record<string, number>>(user.id ? '/orders/counts' : null, fetcher, {
    refreshInterval: 30_000,
  });

  const signOut = () => {
    session.clear();
    router.replace('/login');
  };

  const items = nav.filter((item) => !item.adminOnly || user.role === 'ADMIN');
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  const pendingFor = (item: (typeof nav)[number]) => (item.badge ? (counts?.new ?? 0) : 0);

  return (
    <UserContext.Provider value={user}>
      <ToastProvider>
        <div className="flex min-h-dvh flex-col lg:flex-row">
          {/* Phone and tablet: slim brand bar on top, sections along the bottom where the thumb is. */}
          <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between bg-denim-deep ps-4 pe-2 text-white lg:hidden print:hidden">
            <Wordmark className="text-xl" />
            <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-white/70 hover:bg-white/10 hover:text-white">
              <LogOut className="size-[18px]" />
            </button>
          </header>

          <aside className="relative z-10 hidden shrink-0 bg-denim-deep text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-60 lg:flex-col print:hidden">
            <div className="selvedge absolute inset-y-0 end-0 w-1.5" aria-hidden />
            <div className="px-6 pt-7 pb-6">
              <Wordmark className="text-3xl" />
              <p className="mt-1 text-sm text-white/60">الكاشير والمخزون</p>
            </div>
            <nav className="flex flex-1 flex-col gap-1 px-3" aria-label="الأقسام">
              {items.map((item) => {
                const active = isActive(item.href);
                const pending = pendingFor(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'flex items-center gap-3 rounded-tag px-3 py-2.5 text-[15px] transition-colors',
                      active ? 'bg-white font-medium text-denim-deep' : 'text-white/75 hover:bg-white/10 hover:text-white',
                    )}
                  >
                    <item.icon className="size-[18px]" aria-hidden />
                    <span className="flex-1">{item.label}</span>
                    {pending > 0 && (
                      <span className="num rounded-full bg-selvedge px-1.5 text-xs leading-5 font-semibold text-white" aria-label={`${pending} طلب جديد`}>
                        {pending}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
            <div className="flex items-center justify-between gap-2 border-t border-white/10 px-5 py-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{user.name}</p>
                <p className="text-xs text-white/55">{user.id ? (user.role === 'ADMIN' ? 'مدير' : 'كاشير') : '\u00a0'}</p>
              </div>
              <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-white/70 hover:bg-white/10 hover:text-white">
                <LogOut className="size-[18px]" />
              </button>
            </div>
          </aside>

          <main className="min-w-0 flex-1 pb-16 lg:pb-0">{children}</main>

          <nav className="fixed inset-x-0 bottom-0 z-20 flex h-16 overflow-x-auto border-t border-line bg-surface lg:hidden print:hidden" aria-label="الأقسام">
            {items.map((item) => {
              const active = isActive(item.href);
              const pending = pendingFor(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'relative flex min-w-[3.25rem] flex-1 flex-col items-center justify-center gap-1 text-[11px]',
                    active ? 'font-semibold text-denim' : 'text-muted',
                  )}
                >
                  {active && <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-denim" aria-hidden />}
                  <span className="relative">
                    <item.icon className="size-5" aria-hidden />
                    {pending > 0 && (
                      <span className="num absolute -end-2.5 -top-1.5 rounded-full bg-selvedge px-1 text-[10px] leading-4 font-semibold text-white" aria-label={`${pending} طلب جديد`}>
                        {pending}
                      </span>
                    )}
                  </span>
                  <span className="max-w-full truncate">{item.short}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </ToastProvider>
    </UserContext.Provider>
  );
}
