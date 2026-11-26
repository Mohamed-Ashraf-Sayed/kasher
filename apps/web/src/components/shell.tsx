'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import { Boxes, LayoutDashboard, LogOut, PackageCheck, Receipt, ScanBarcode, Settings, Truck } from 'lucide-react';
import { fetcher, session } from '@/lib/api';
import type { User } from '@/lib/types';
import { ToastProvider, cx } from './ui';

// Before the saved session is read (first paint) everyone is a signed-out cashier; requests then send them to /login.
const guest: User = { id: '', name: '', role: 'CASHIER' };
const UserContext = createContext<User>(guest);
export const useUser = () => useContext(UserContext);

const nav = [
  { href: '/', label: 'النهارده', icon: LayoutDashboard },
  { href: '/pos', label: 'الكاشير', icon: ScanBarcode },
  { href: '/products', label: 'الموديلات والجرد', icon: Boxes },
  { href: '/orders', label: 'طلبات الأونلاين', icon: PackageCheck, badge: true },
  { href: '/sales', label: 'الفواتير', icon: Receipt },
  { href: '/shipping', label: 'شركات الشحن', icon: Truck },
  { href: '/settings', label: 'الإعدادات والربط', icon: Settings, adminOnly: true },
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

  return (
    <UserContext.Provider value={user}>
      <ToastProvider>
        <div className="flex min-h-dvh flex-col lg:flex-row">
          <aside className="relative z-10 flex shrink-0 bg-denim-deep text-white lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:flex-col print:hidden">
            <div className="selvedge absolute inset-y-0 end-0 hidden w-1.5 lg:block" aria-hidden />
            <div className="hidden px-6 pt-7 pb-6 lg:block">
              <p className="font-display text-3xl font-bold tracking-[0.18em]">VERO</p>
              <p className="mt-1 text-sm text-white/60">الكاشير والمخزون</p>
            </div>
            <nav className="flex flex-1 gap-1 overflow-x-auto px-2 py-2 lg:flex-col lg:px-3 lg:py-0" aria-label="الأقسام">
              {nav
                .filter((item) => !item.adminOnly || user.role === 'ADMIN')
                .map((item) => {
                  const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  const pending = item.badge ? (counts?.new ?? 0) : 0;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'flex shrink-0 items-center gap-3 rounded-tag px-3 py-2.5 text-[15px] whitespace-nowrap transition-colors',
                        active ? 'bg-white text-denim-deep font-medium' : 'text-white/75 hover:bg-white/10 hover:text-white',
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
              <button type="button" onClick={signOut} className="flex shrink-0 items-center gap-2 rounded-tag px-3 py-2.5 text-white/75 hover:bg-white/10 lg:hidden">
                <LogOut className="size-[18px]" aria-hidden />
                خروج
              </button>
            </nav>
            <div className="hidden items-center justify-between gap-2 border-t border-white/10 px-5 py-4 lg:flex">
              <div className="min-w-0">
                <p className="truncate font-medium">{user.name}</p>
                <p className="text-xs text-white/55">{user.role === 'ADMIN' ? 'مدير' : 'كاشير'}</p>
              </div>
              <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-white/70 hover:bg-white/10 hover:text-white">
                <LogOut className="size-[18px]" />
              </button>
            </div>
          </aside>
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </ToastProvider>
    </UserContext.Provider>
  );
}
