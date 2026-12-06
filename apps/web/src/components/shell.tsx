'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import {
  Bell,
  Boxes,
  ChartColumn,
  ChevronDown,
  Ellipsis,
  Factory,
  LayoutDashboard,
  LogOut,
  PackageCheck,
  Plus,
  Printer,
  Receipt,
  ScanBarcode,
  Search,
  Settings,
  Truck,
  Users,
  Wallet,
  type LucideIcon, BookmarkCheck, Landmark } from 'lucide-react';
import { api, fetcher, session } from '@/lib/api';
import { roleLabels, type Capability, type User } from '@/lib/types';
import { BrandMark, ToastProvider, Wordmark, cx } from './ui';
import { OfflineSupport } from './offline';
import { CommandPalette } from './command-palette';
import { MyPhoto } from './my-photo';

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
      { href: '/reservations', label: 'الحجز بعربون', short: 'الحجز', icon: BookmarkCheck, needs: 'sell' },
      { href: '/shift', label: 'الوردية', short: 'الوردية', icon: Wallet, needs: 'sell' },
      { href: '/devices', label: 'الطابعات والاسكنر', short: 'الأجهزة', icon: Printer },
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
      { href: '/treasury', label: 'الخزنة والبنك', short: 'الخزنة', icon: Landmark, needs: 'treasury' },
      { href: '/reports', label: 'التقارير', short: 'التقارير', icon: ChartColumn, needs: 'reports' },
      { href: '/settings', label: 'الإعدادات والربط', short: 'الإعدادات', icon: Settings, needs: 'settings' },
    ],
  },
];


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

  const current = items.find((item) => isActive(item.href));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <UserContext.Provider value={user}>
      <OfflineSupport>
        <ToastProvider>
          <div className="flex min-h-dvh flex-col gap-4 lg:flex-row lg:p-4">
            {/* Desktop: the sections live in a floating panel. */}
            <aside className="hidden w-[16.5rem] shrink-0 flex-col rounded-card bg-surface shadow-xs lg:sticky lg:top-4 lg:flex lg:h-[calc(100dvh-2rem)] print:hidden">
              <div className="flex items-center gap-3 px-5 pt-6 pb-5">
                <BrandMark className="size-10 rounded-[11px]" />
                <div className="leading-tight">
                  <Wordmark className="text-[19px] tracking-[0.06em] text-ink" />
                  <p className="text-[12px] text-muted">نقطة البيع والمخزون</p>
                </div>
              </div>

              <nav className="flex-1 overflow-y-auto px-4 pb-4" aria-label="الأقسام">
                {groups.map((group) => {
                  const key = group.title ?? 'home';
                  const closed = collapsed[key];
                  return (
                    <div key={key} className="mb-3 border-b border-line pb-3 last:border-0">
                      {group.title && (
                        <button
                          type="button"
                          onClick={() => setCollapsed({ ...collapsed, [key]: !closed })}
                          aria-expanded={!closed}
                          className="mb-1 flex w-full items-center justify-between px-2 py-1 text-[13px] text-muted hover:text-ink"
                        >
                          {group.title}
                          <ChevronDown className={cx('size-4 transition-transform', closed && 'rotate-90')} aria-hidden />
                        </button>
                      )}
                      {!closed && (
                        <ul className="space-y-1">
                          {group.items.map((item) => {
                            const active = isActive(item.href);
                            const pending = pendingFor(item);
                            return (
                              <li key={item.href} className="relative">
                                {active && <span className="absolute -start-4 top-2 bottom-2 w-[3px] rounded-e-full bg-denim" aria-hidden />}
                                <Link
                                  href={item.href}
                                  aria-current={active ? 'page' : undefined}
                                  className={cx(
                                    'flex h-11 items-center gap-3 rounded-[12px] px-3 text-[15px] transition-colors',
                                    active ? 'bg-subtle font-medium text-ink' : 'text-body hover:bg-subtle hover:text-ink',
                                  )}
                                >
                                  <item.icon className={cx('size-5 shrink-0', active ? 'text-ink' : 'text-muted')} strokeWidth={1.7} aria-hidden />
                                  <span className="flex-1 truncate">{item.label}</span>
                                  {pending > 0 && (
                                    <span className="num flex h-5 min-w-5 items-center justify-center rounded-full bg-denim px-1.5 text-[11px] font-semibold text-white" aria-label={`${pending} طلب جديد`}>
                                      {pending}
                                    </span>
                                  )}
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </nav>

              {/* The till's state, where the reference keeps its promo card: the one thing a cashier must not forget. */}
              {canSell && shift !== undefined && (
                <div className="mx-4 mb-4 rounded-[16px] bg-subtle p-4">
                  <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                    <span className="relative flex size-2.5" aria-hidden>
                      {shift && <span className="animate-ping-soft absolute inset-0 rounded-full bg-ok" />}
                      <span className={cx('relative size-2.5 rounded-full', shift ? 'bg-ok' : 'bg-faint')} />
                    </span>
                    {shift ? 'الوردية مفتوحة' : 'مفيش وردية مفتوحة'}
                  </p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{shift ? 'متنساش تقفلها بعدّ الدرج آخر اليوم.' : 'افتح وردية برصيد الدرج عشان تبدأ تبيع.'}</p>
                  <Link href="/shift" className="mt-3 flex h-10 items-center justify-center rounded-[12px] bg-denim text-sm font-medium text-white transition-colors hover:bg-denim-strong">
                    {shift ? 'روح للوردية' : 'افتح وردية'}
                  </Link>
                </div>
              )}
            </aside>

            <div className="flex min-w-0 flex-1 flex-col gap-4">
              {/* Top bar: page name, search, notifications and the signed-in account. */}
              <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-4 bg-surface px-4 shadow-xs lg:top-4 lg:rounded-card lg:px-6 print:hidden">
                <span className="flex items-center gap-2 lg:hidden">
                  <BrandMark className="size-8" />
                  <Wordmark className="text-sm text-ink" />
                </span>
                <p className="hidden text-[19px] font-semibold text-ink lg:block" aria-hidden>{current?.label ?? 'VERO'}</p>
                <button
                  type="button"
                  onClick={() => setSearching(true)}
                  className="ms-auto flex h-10 items-center gap-2.5 rounded-[12px] bg-subtle px-3.5 text-[14px] text-muted transition-colors hover:text-ink lg:ms-4 lg:w-[26rem]"
                >
                  <Search className="size-[18px] shrink-0" aria-hidden />
                  <span className="hidden flex-1 truncate text-start sm:block">ابحث عن موديل، باركود، أو شاشة…</span>
                  <kbd dir="ltr" className="num hidden rounded-md bg-surface px-1.5 text-[11px] leading-5 text-muted shadow-xs lg:block">⌘ K</kbd>
                </button>
                <div className="hidden flex-1 lg:block" />
                {canSell && (
                  <Link href="/orders?tab=new" aria-label="طلبات جديدة" className="relative flex size-10 items-center justify-center rounded-full bg-subtle text-body hover:text-ink">
                    <Bell className="size-[18px]" aria-hidden />
                    {(counts?.new ?? 0) > 0 && <span className="absolute end-2.5 top-2.5 size-2 rounded-full bg-selvedge ring-2 ring-subtle" aria-hidden />}
                  </Link>
                )}
                {canSell && !pathname.startsWith('/pos') && (
                  <Link href="/pos" className="hidden h-10 items-center gap-1.5 rounded-[12px] bg-denim px-4 text-sm font-medium text-white transition-colors hover:bg-denim-strong sm:inline-flex">
                    <Plus className="size-4" aria-hidden />
                    بيع جديد
                  </Link>
                )}
                <div className="flex items-center gap-2.5">
                  <MyPhoto user={user} onChange={setUser} />
                  <div className="hidden leading-tight xl:block">
                    <p className="text-[13px] font-semibold text-ink">{user.name || '\u00a0'}</p>
                    <p className="text-[11.5px] text-muted">{user.id ? roleLabels[user.role] : '\u00a0'}</p>
                  </div>
                  <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-full p-2 text-muted hover:bg-subtle hover:text-ink">
                    <LogOut className="size-[18px]" />
                  </button>
                </div>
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
