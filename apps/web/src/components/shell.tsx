'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import { Boxes, ChartColumn, Ellipsis, Factory, LayoutDashboard, LogOut, PackageCheck, Receipt, ScanBarcode, Settings, Truck, Users, Wallet } from 'lucide-react';
import { api, fetcher, session } from '@/lib/api';
import { roleLabels, type Capability, type User } from '@/lib/types';
import { ToastProvider, Wordmark, cx } from './ui';
import { OfflineSupport } from './offline';

// Before the saved session is read (first paint) everyone is a signed-out cashier; requests then send them to /login.
const guest: User = { id: '', name: '', role: 'CASHIER', capabilities: [] };
const UserContext = createContext<User>(guest);
export const useUser = () => useContext(UserContext);
/** May the signed-in account use this part of the system? */
export const useCan = (capability: Capability) => useContext(UserContext).capabilities.includes(capability);

const nav = [
  { href: '/', label: 'النهارده', short: 'النهارده', icon: LayoutDashboard, primary: true },
  { href: '/pos', needs: 'sell' as Capability, label: 'الكاشير', short: 'الكاشير', icon: ScanBarcode, primary: true },
  { href: '/products', label: 'الموديلات والجرد', short: 'الموديلات', icon: Boxes, primary: true },
  { href: '/orders', needs: 'sell' as Capability, label: 'طلبات الأونلاين', short: 'الطلبات', icon: PackageCheck, badge: true, primary: true },
  { href: '/sales', needs: 'sell' as Capability, label: 'الفواتير', short: 'الفواتير', icon: Receipt },
  { href: '/customers', needs: 'sell' as Capability, label: 'العملاء', short: 'العملاء', icon: Users },
  { href: '/shift', needs: 'sell' as Capability, label: 'الوردية', short: 'الوردية', icon: Wallet },
  { href: '/purchases', label: 'المشتريات والموردين', short: 'المشتريات', icon: Factory, needs: 'purchasing' as Capability },
  { href: '/reports', label: 'التقارير', short: 'التقارير', icon: ChartColumn, needs: 'reports' as Capability },
  { href: '/shipping', needs: 'sell' as Capability, label: 'شركات الشحن', short: 'الشحن', icon: Truck },
  { href: '/settings', label: 'الإعدادات والربط', short: 'الإعدادات', icon: Settings, needs: 'settings' as Capability },
];

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User>(guest);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    const saved = session.user();
    if (!saved || !session.token()) {
      router.replace('/login');
      return;
    }
    setUser({ ...saved, capabilities: saved.capabilities ?? [] });
    // The saved copy can be stale (role changed, or saved before roles existed): ask the server.
    api<{ user: User }>('/auth/me')
      .then(({ user: current }) => {
        session.save(session.token()!, current);
        setUser(current);
      })
      .catch(() => {});
  }, [router]);

  const { data: counts } = useSWR<Record<string, number>>(user.capabilities.includes('sell') ? '/orders/counts' : null, fetcher, {
    refreshInterval: 30_000,
  });

  const signOut = () => {
    session.clear();
    router.replace('/login');
  };

  const items = nav.filter((item) => !('needs' in item) || user.capabilities.includes(item.needs as Capability));
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  const pendingFor = (item: (typeof nav)[number]) => (item.badge ? (counts?.new ?? 0) : 0);

  return (
    <UserContext.Provider value={user}>
      <OfflineSupport>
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
            <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3" aria-label="الأقسام">
              {items.map((item) => {
                const active = isActive(item.href);
                const pending = pendingFor(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'flex items-center gap-3 rounded-tag px-3 py-2 text-[15px] transition-colors',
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
                <p className="text-xs text-white/55">{user.id ? roleLabels[user.role] : '\u00a0'}</p>
              </div>
              <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-white/70 hover:bg-white/10 hover:text-white">
                <LogOut className="size-[18px]" />
              </button>
            </div>
          </aside>

          <main className="min-w-0 flex-1 pb-16 lg:pb-0">{children}</main>

          {/* Phone: the four everyday sections, and everything else one tap away. */}
          <nav className="fixed inset-x-0 bottom-0 z-20 flex h-16 border-t border-line bg-surface lg:hidden print:hidden" aria-label="الأقسام">
            {items
              .filter((item) => item.primary)
              .map((item) => {
                const active = isActive(item.href);
                const pending = pendingFor(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setMoreOpen(false)}
                    className={cx('relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px]', active && !moreOpen ? 'font-semibold text-denim' : 'text-muted')}
                  >
                    {active && !moreOpen && <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-denim" aria-hidden />}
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
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen(!moreOpen)}
              className={cx(
                'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px]',
                moreOpen || items.some((item) => !item.primary && isActive(item.href)) ? 'font-semibold text-denim' : 'text-muted',
              )}
            >
              {(moreOpen || items.some((item) => !item.primary && isActive(item.href))) && <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-denim" aria-hidden />}
              <Ellipsis className="size-5" aria-hidden />
              المزيد
            </button>
          </nav>

          {moreOpen && (
            <div className="animate-fade fixed inset-0 z-10 bg-denim-deep/45 lg:hidden" onClick={() => setMoreOpen(false)}>
              <ul className="animate-rise absolute inset-x-0 bottom-16 grid grid-cols-3 gap-1 rounded-t-lg bg-surface p-3" onClick={(event) => event.stopPropagation()}>
                {items
                  .filter((item) => !item.primary)
                  .map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={() => setMoreOpen(false)}
                        aria-current={isActive(item.href) ? 'page' : undefined}
                        className={cx('flex flex-col items-center gap-1.5 rounded-tag px-2 py-3 text-sm', isActive(item.href) ? 'bg-denim-soft font-medium text-denim' : 'text-ink hover:bg-canvas')}
                      >
                        <item.icon className="size-5" aria-hidden />
                        {item.short}
                      </Link>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      </ToastProvider>
      </OfflineSupport>
    </UserContext.Provider>
  );
}
