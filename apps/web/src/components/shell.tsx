'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import {
  Boxes,
  ChartColumn,
  Ellipsis,
  Factory,
  LayoutDashboard,
  LogOut,
  PackageCheck,
  Plus,
  Receipt,
  ScanBarcode,
  Search,
  Settings,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { api, fetcher, session } from '@/lib/api';
import { roleLabels, type Capability, type User } from '@/lib/types';
import { BrandMark, ToastProvider, Wordmark, cx } from './ui';
import { OfflineSupport } from './offline';
import { CommandPalette } from './command-palette';

// Before the saved session is read (first paint) everyone is a signed-out cashier; requests then send them to /login.
const guest: User = { id: '', name: '', role: 'CASHIER', capabilities: [] };
const UserContext = createContext<User>(guest);
export const useUser = () => useContext(UserContext);
/** May the signed-in account use this part of the system? */
export const useCan = (capability: Capability) => useContext(UserContext).capabilities.includes(capability);

export interface NavItem {
  href: string;
  label: string;
  short: string;
  icon: LucideIcon;
  needs?: Capability;
  /** Shown in the phone's bottom bar; the rest sit behind "More". */
  primary?: boolean;
  badge?: boolean;
}

/** The sections of the system, grouped the way the shop thinks about its day. */
export const navGroups: { title: string | null; items: NavItem[] }[] = [
  { title: null, items: [{ href: '/', label: 'النهارده', short: 'النهارده', icon: LayoutDashboard, primary: true }] },
  {
    title: 'البيع',
    items: [
      { href: '/pos', label: 'الكاشير', short: 'الكاشير', icon: ScanBarcode, needs: 'sell', primary: true },
      { href: '/sales', label: 'الفواتير', short: 'الفواتير', icon: Receipt, needs: 'sell' },
      { href: '/customers', label: 'العملاء', short: 'العملاء', icon: Users, needs: 'sell' },
      { href: '/shift', label: 'الوردية', short: 'الوردية', icon: Wallet, needs: 'sell' },
    ],
  },
  {
    title: 'الأونلاين',
    items: [
      { href: '/orders', label: 'طلبات الأونلاين', short: 'الطلبات', icon: PackageCheck, needs: 'sell', primary: true, badge: true },
      { href: '/shipping', label: 'شركات الشحن', short: 'الشحن', icon: Truck, needs: 'sell' },
    ],
  },
  {
    title: 'المخزون',
    items: [
      { href: '/products', label: 'الموديلات والجرد', short: 'الموديلات', icon: Boxes, primary: true },
      { href: '/purchases', label: 'المشتريات والموردين', short: 'المشتريات', icon: Factory, needs: 'purchasing' },
    ],
  },
  {
    title: 'الإدارة',
    items: [
      { href: '/reports', label: 'التقارير', short: 'التقارير', icon: ChartColumn, needs: 'reports' },
      { href: '/settings', label: 'الإعدادات والربط', short: 'الإعدادات', icon: Settings, needs: 'settings' },
    ],
  },
];

const initials = (name: string) => name.trim().slice(0, 1) || '·';

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User>(guest);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searching, setSearching] = useState(false);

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

  // Ctrl/⌘ + K opens search from anywhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const canSell = user.capabilities.includes('sell');
  const { data: counts } = useSWR<Record<string, number>>(canSell ? '/orders/counts' : null, fetcher, { refreshInterval: 30_000 });
  const { data: shift } = useSWR<{ seq: number } | null>(canSell ? '/shifts/current' : null, fetcher, { refreshInterval: 60_000 });

  const allowed = (item: NavItem) => !item.needs || user.capabilities.includes(item.needs);
  const groups = navGroups.map((group) => ({ ...group, items: group.items.filter(allowed) })).filter((group) => group.items.length > 0);
  const items = groups.flatMap((group) => group.items);
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  const pendingFor = (item: NavItem) => (item.badge ? (counts?.new ?? 0) : 0);
  const moreActive = moreOpen || items.some((item) => !item.primary && isActive(item.href));

  const signOut = () => {
    session.clear();
    router.replace('/login');
  };

  return (
    <UserContext.Provider value={user}>
      <OfflineSupport>
        <ToastProvider>
          <div className="flex min-h-dvh flex-col lg:flex-row">
            {/* Desktop: sections down the side. */}
            <aside className="hidden w-[15.5rem] shrink-0 border-e border-line bg-canvas lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col print:hidden">
              <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
                <BrandMark className="size-8" />
                <div className="leading-tight">
                  <Wordmark className="text-[15px] text-ink" />
                  <p className="text-[11px] text-muted">نقطة البيع والمخزون</p>
                </div>
              </div>

              <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="الأقسام">
                {groups.map((group) => (
                  <div key={group.title ?? 'home'} className="mb-4 last:mb-0">
                    {group.title && <p className="mb-1 px-2.5 text-[11px] font-medium text-faint">{group.title}</p>}
                    <ul className="space-y-0.5">
                      {group.items.map((item) => {
                        const active = isActive(item.href);
                        const pending = pendingFor(item);
                        return (
                          <li key={item.href}>
                            <Link
                              href={item.href}
                              aria-current={active ? 'page' : undefined}
                              className={cx(
                                'group flex h-[34px] items-center gap-2.5 rounded-tag px-2.5 text-[13px] transition-colors',
                                active ? 'bg-surface font-medium text-ink shadow-control' : 'text-muted hover:bg-hover hover:text-ink',
                              )}
                            >
                              <item.icon className={cx('size-[17px] shrink-0', active ? 'text-denim' : 'text-faint group-hover:text-muted')} strokeWidth={active ? 2.2 : 1.9} aria-hidden />
                              <span className="flex-1 truncate">{item.label}</span>
                              {pending > 0 && (
                                <span className="num rounded-full bg-selvedge px-1.5 text-[11px] leading-[18px] font-semibold text-white" aria-label={`${pending} طلب جديد`}>
                                  {pending}
                                </span>
                              )}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </nav>

              <div className="flex items-center gap-2.5 border-t border-line p-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-denim to-[#22d3ee] text-[13px] font-semibold text-white" aria-hidden>
                  {initials(user.name)}
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <p className="truncate text-[13px] font-semibold text-ink">{user.name || ' '}</p>
                  <p className="text-[11px] text-muted">{user.id ? roleLabels[user.role] : ' '}</p>
                </div>
                <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-faint hover:bg-subtle hover:text-ink">
                  <LogOut className="size-4" />
                </button>
              </div>
            </aside>

            <div className="flex min-w-0 flex-1 flex-col">
              {/* Top bar: search, the state of the till, and the one action staff reach for most. */}
              <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-canvas/85 px-4 backdrop-blur lg:px-6 print:hidden">
                <span className="flex items-center gap-2 lg:hidden">
                  <BrandMark className="size-7" />
                  <Wordmark className="text-sm text-ink" />
                </span>
                <button
                  type="button"
                  onClick={() => setSearching(true)}
                  className="ms-auto flex h-8 items-center gap-2 rounded-tag bg-surface px-3 text-[12.5px] text-faint shadow-control transition-colors hover:text-ink lg:ms-0 lg:w-80"
                >
                  <Search className="size-4 shrink-0" aria-hidden />
                  <span className="hidden flex-1 text-start sm:block">ابحث عن شاشة أو موديل</span>
                  <kbd dir="ltr" className="num hidden rounded border border-line bg-surface px-1.5 text-[11px] leading-5 text-faint lg:block">
                    Ctrl K
                  </kbd>
                </button>
                <div className="hidden flex-1 lg:block" />
                {canSell && shift !== undefined && (
                  <Link
                    href="/shift"
                    className="hidden h-8 items-center gap-2 rounded-full bg-surface px-3 text-[12px] font-medium text-body shadow-control hover:text-ink sm:flex"
                  >
                    <span className="relative flex size-2" aria-hidden>
                      {shift && <span className="animate-ping-soft absolute inset-0 rounded-full bg-ok" />}
                      <span className={cx('relative size-2 rounded-full', shift ? 'bg-ok' : 'bg-faint')} />
                    </span>
                    {shift ? 'الوردية مفتوحة' : 'مفيش وردية مفتوحة'}
                  </Link>
                )}
                {canSell && !pathname.startsWith('/pos') && (
                  <Link href="/pos" className="hidden h-8 items-center gap-1.5 rounded-tag bg-denim px-3 text-[12.5px] font-medium text-white shadow-[0_1px_2px_rgb(0_0_0/0.16),inset_0_1px_0_rgb(255_255_255/0.16)] transition-colors hover:bg-denim-strong sm:inline-flex">
                    <Plus className="size-4" aria-hidden />
                    بيع جديد
                  </Link>
                )}
                <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-muted hover:bg-subtle hover:text-ink lg:hidden">
                  <LogOut className="size-[18px]" />
                </button>
              </header>

              <main className="min-w-0 flex-1 pb-16 lg:pb-0">{children}</main>
            </div>

            {/* Phone: the four everyday sections, and everything else one tap away. */}
            <nav className="fixed inset-x-0 bottom-0 z-20 flex h-16 border-t border-line bg-surface lg:hidden print:hidden" aria-label="الأقسام">
              {items
                .filter((item) => item.primary)
                .map((item) => {
                  const active = isActive(item.href) && !moreOpen;
                  const pending = pendingFor(item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setMoreOpen(false)}
                      className={cx('relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px]', active ? 'font-semibold text-denim' : 'font-medium text-muted')}
                    >
                      {active && <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-denim" aria-hidden />}
                      <span className="relative">
                        <item.icon className="size-5" strokeWidth={active ? 2.2 : 1.9} aria-hidden />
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
                className={cx('relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px]', moreActive ? 'font-semibold text-denim' : 'font-medium text-muted')}
              >
                {moreActive && <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-denim" aria-hidden />}
                <Ellipsis className="size-5" aria-hidden />
                المزيد
              </button>
            </nav>

            {moreOpen && (
              <div className="animate-fade fixed inset-0 z-10 bg-ink/50 lg:hidden" onClick={() => setMoreOpen(false)}>
                <ul className="animate-rise absolute inset-x-0 bottom-16 grid grid-cols-3 gap-1 rounded-t-2xl bg-surface p-3" onClick={(event) => event.stopPropagation()}>
                  {items
                    .filter((item) => !item.primary)
                    .map((item) => (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setMoreOpen(false)}
                          aria-current={isActive(item.href) ? 'page' : undefined}
                          className={cx('flex flex-col items-center gap-1.5 rounded-tag px-2 py-3 text-[13px] font-medium', isActive(item.href) ? 'bg-denim-soft text-denim-strong' : 'text-body hover:bg-subtle')}
                        >
                          <item.icon className="size-5" aria-hidden />
                          {item.short}
                        </Link>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {searching && <CommandPalette items={items} onClose={() => setSearching(false)} />}
          </div>
        </ToastProvider>
      </OfflineSupport>
    </UserContext.Provider>
  );
}
