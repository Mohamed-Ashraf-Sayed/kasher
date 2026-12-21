'use client';

import { rememberInvoice } from '@/lib/invoice-links';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import {
  ArrowLeftRight,
  Trophy,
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
  MonitorSmartphone,
  ReceiptText,
  IdCard,
  Fingerprint,
  TrendingUp,
  Scale,
  BookOpenText,
  ListTree,
  Handshake,
  Receipt,
  ScanBarcode,
  Search,
  Settings,
  Truck,
  Users,
  Wallet,
  type LucideIcon, BookmarkCheck, Landmark, Award, Coins, Undo2 } from 'lucide-react';
import { api, appUrl, fetcher, session } from '@/lib/api';
import { roleLabels, type Capability, type User } from '@/lib/types';
import { BrandMark, ToastProvider, Wordmark, cx } from './ui';
import { OfflineSupport } from './offline';
import { CommandPalette } from './command-palette';
import { MyPhoto } from './my-photo';
import { AlertsBell } from './alerts';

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
      { href: '/showroom', label: 'شاشة العميل', short: 'شاشة العميل', icon: MonitorSmartphone },
    ],
  },
  {
    title: 'الولاء',
    items: [
      { href: '/loyalty/overview', label: 'برنامج النقاط', short: 'النقاط', icon: Award, needs: 'sell' },
      { href: '/loyalty/members', label: 'أرصدة العملاء', short: 'الأرصدة', icon: Coins, needs: 'sell' },
    ],
  },
  {
    title: 'الأونلاين',
    items: [
      { href: '/orders', label: 'طلبات الأونلاين', short: 'الطلبات', icon: PackageCheck, needs: 'sell', primary: true, badge: true },
      { href: '/web-returns', label: 'مرتجعات الموقع', short: 'المرتجعات', icon: Undo2, needs: 'sell' },
      { href: '/shipping', label: 'شركات الشحن', short: 'الشحن', icon: Truck, needs: 'sell' },
    ],
  },
  {
    title: 'المخزون',
    items: [
      { href: '/products', label: 'الموديلات والجرد', short: 'الموديلات', icon: Boxes, primary: true },
      { href: '/movements', label: 'حركة الأصناف', short: 'الحركة', icon: ArrowLeftRight, needs: 'catalog' },
      { href: '/purchases', label: 'فواتير المشتريات', short: 'المشتريات', icon: Factory, needs: 'purchasing' },
      { href: '/suppliers', label: 'حسابات الموردين', short: 'الموردون', icon: ReceiptText, needs: 'purchasing' },
    ],
  },
  {
    title: 'الحسابات',
    items: [
      { href: '/accounting/income', label: 'قائمة الدخل', short: 'قائمة الدخل', icon: TrendingUp, needs: 'reports' },
      { href: '/accounting/balance', label: 'الميزانية العمومية', short: 'الميزانية', icon: Scale, needs: 'reports' },
      { href: '/accounting/journal', label: 'قيود اليومية', short: 'القيود', icon: BookOpenText, needs: 'reports' },
      { href: '/accounting/chart', label: 'دليل الحسابات', short: 'الدليل', icon: ListTree, needs: 'reports' },
      { href: '/accounting/partners', label: 'الشركاء ورأس المال', short: 'الشركاء', icon: Handshake, needs: 'reports' },
    ],
  },
  {
    title: 'الموظفون',
    items: [
      { href: '/staff/employees', label: 'الموظفون والمرتبات', short: 'الموظفون', icon: IdCard, needs: 'reports' },
      { href: '/staff/attendance', label: 'الحضور والبصمة', short: 'الحضور', icon: Fingerprint, needs: 'reports' },
      { href: '/staff/performance', label: 'حركة الموظفين', short: 'الحركة', icon: Trophy, needs: 'reports' },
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
  const pathname = usePathname();
  const [user, setUser] = useState<User>(guest);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const saved = session.user();
    if (!saved || !session.token()) {
      rememberInvoice();
      window.location.replace(appUrl('/login'));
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
  }, []);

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
    window.location.replace(appUrl('/login'));
  };

  const current = items.find((item) => isActive(item.href));
  // The cashier screen takes the whole window, like a till: no side rail and its own bar.
  const bare = pathname.startsWith('/pos');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <UserContext.Provider value={user}>
      <OfflineSupport cashier={bare}>
        <ToastProvider>
          <div className={cx('flex flex-col lg:flex-row', bare ? 'min-h-0 flex-1' : 'min-h-dvh')}>
            {/* Desktop: the sections live on an ink rail down the side of the screen. */}
            <aside className={cx('hidden w-[15.5rem] shrink-0 flex-col bg-denim-deep text-white lg:sticky lg:top-0 lg:h-dvh print:hidden', !bare && 'lg:flex')}>
              <div className="px-5 pt-5">
                <div className="flex items-center gap-3">
                  <BrandMark invert className="size-9" />
                  <div className="leading-tight">
                    <Wordmark className="text-[18px] text-white" />
                    <p className="text-[12.5px] text-white/50">نقطة البيع والمخزون</p>
                  </div>
                </div>
                {/* The one flourish: a row of stitches, as on the label sewn into a collar. */}
                <div className="stitch mt-4 text-camel-bright/70" aria-hidden />
              </div>

              <nav className="flex-1 overflow-y-auto px-3 pt-3 pb-4" aria-label="الأقسام">
                {groups.map((group) => {
                  const key = group.title ?? 'home';
                  const closed = collapsed[key];
                  return (
                    <div key={key} className="mb-2">
                      {group.title && (
                        <button
                          type="button"
                          onClick={() => setCollapsed({ ...collapsed, [key]: !closed })}
                          aria-expanded={!closed}
                          className="mt-2 mb-1 flex w-full items-center justify-between px-3 py-1 text-[13px] font-semibold text-white/45 hover:text-white/80"
                        >
                          {group.title}
                          <ChevronDown className={cx('size-3.5 transition-transform', closed && 'rotate-90')} aria-hidden />
                        </button>
                      )}
                      {!closed && (
                        <ul className="space-y-0.5">
                          {group.items.map((item) => {
                            const active = isActive(item.href);
                            const pending = pendingFor(item);
                            return (
                              <li key={item.href} className="relative">
                                {active && <span className="absolute -start-3 top-1.5 bottom-1.5 w-[3px] rounded-e-full bg-camel-bright" aria-hidden />}
                                <Link
                                  href={item.href}
                                  aria-current={active ? 'page' : undefined}
                                  className={cx(
                                    'flex h-10 items-center gap-3 rounded-tag px-3 text-[14.5px] transition-colors',
                                    active ? 'bg-white/10 font-semibold text-white' : 'text-white/70 hover:bg-white/5 hover:text-white',
                                  )}
                                >
                                  <item.icon className={cx('size-[18px] shrink-0', active ? 'text-camel-bright' : 'text-white/50')} strokeWidth={1.8} aria-hidden />
                                  <span className="flex-1 truncate">{item.label}</span>
                                  {pending > 0 && (
                                    <span className="num flex h-5 min-w-5 items-center justify-center rounded-[6px] bg-camel-bright px-1.5 text-[12px] font-bold text-ink" aria-label={`${pending} طلب جديد`}>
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

              {/* The till's state: the one thing a cashier must not forget. */}
              {canSell && shift !== undefined && (
                <Link href="/shift" className="group mx-3 mb-3 flex items-center gap-3 rounded-tag border border-white/10 px-3 py-2.5 transition-colors hover:bg-white/5">
                  <span className="relative flex size-2.5 shrink-0" aria-hidden>
                    {shift && <span className="animate-ping-soft absolute inset-0 rounded-full bg-[#4fd08c]" />}
                    <span className={cx('relative size-2.5 rounded-full', shift ? 'bg-[#4fd08c]' : 'bg-white/30')} />
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-[13.5px] font-semibold text-white">{shift ? 'الوردية مفتوحة' : 'مفيش وردية مفتوحة'}</span>
                    <span className="block truncate text-[12.5px] text-white/50">{shift ? 'اقفلها بعدّ الدرج آخر اليوم' : 'افتح وردية عشان تبدأ تبيع'}</span>
                  </span>
                  <ChevronDown className="size-4 rotate-90 text-white/40 group-hover:text-white" aria-hidden />
                </Link>
              )}
            </aside>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {/* Top bar: page name, search, notifications and the signed-in account. */}
              <header className={cx('sticky top-0 z-20 h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 lg:px-6 print:hidden', bare ? 'hidden' : 'flex')}>
                <span className="flex items-center gap-2 lg:hidden">
                  <BrandMark className="size-8" />
                  <Wordmark className="text-sm text-ink" />
                </span>
                <p className="hidden text-[17px] font-bold text-ink lg:block" aria-hidden>{current?.label ?? 'VERO'}</p>
                <button
                  type="button"
                  onClick={() => setSearching(true)}
                  className="ms-auto flex h-9 items-center gap-2.5 rounded-tag border border-line bg-subtle px-3 text-[13.5px] text-muted transition-colors hover:border-line-strong hover:text-ink lg:ms-4 lg:w-[24rem]"
                >
                  <Search className="size-4 shrink-0" aria-hidden />
                  <span className="hidden flex-1 truncate text-start sm:block">ابحث عن موديل، باركود، أو شاشة…</span>
                  <kbd dir="ltr" className="num hidden rounded-[5px] border border-line bg-surface px-1.5 text-[12px] leading-5 text-muted lg:block">⌘ K</kbd>
                </button>
                <div className="hidden flex-1 lg:block" />
                {user.id && <AlertsBell newOrders={counts?.new ?? 0} canSell={canSell} canReport={user.capabilities.includes('reports')} />}
                {canSell && !pathname.startsWith('/pos') && (
                  <Link href="/pos" className="hidden h-9 items-center gap-1.5 rounded-tag bg-denim px-3.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-denim-strong sm:inline-flex">
                    <Plus className="size-4" aria-hidden />
                    بيع جديد
                  </Link>
                )}
                <div className="flex items-center gap-2.5 border-s border-line ps-3">
                  <MyPhoto user={user} onChange={setUser} />
                  <div className="hidden leading-tight xl:block">
                    <p className="text-[13.5px] font-semibold text-ink">{user.name || '\u00a0'}</p>
                    <p className="text-[12.5px] text-muted">{user.id ? roleLabels[user.role] : '\u00a0'}</p>
                  </div>
                  <button type="button" onClick={signOut} aria-label="تسجيل الخروج" className="rounded-tag p-2 text-muted hover:bg-subtle hover:text-ink">
                    <LogOut className="size-[18px]" />
                  </button>
                </div>
              </header>

              <main className={cx('min-w-0 flex-1', bare ? 'min-h-0' : 'pb-16 lg:px-6 lg:pt-5 lg:pb-5')}>{children}</main>
            </div>

            {/* Phone: the four everyday sections, and everything else one tap away. */}
            <nav className={cx('fixed inset-x-0 bottom-0 z-20 h-16 border-t border-line bg-surface lg:hidden print:hidden', bare ? 'hidden' : 'flex')} aria-label="الأقسام">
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
                      className={cx('relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px]', active ? 'font-semibold text-denim' : 'font-medium text-muted')}
                    >
                      {active && <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-denim" aria-hidden />}
                      <span className="relative">
                        <item.icon className="size-5" strokeWidth={active ? 2.2 : 1.9} aria-hidden />
                        {pending > 0 && (
                          <span className="num absolute -end-2.5 -top-1.5 rounded-full bg-selvedge px-1 text-[12px] leading-4 font-semibold text-white" aria-label={`${pending} طلب جديد`}>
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
                className={cx('relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px]', moreActive ? 'font-semibold text-denim' : 'font-medium text-muted')}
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
                          className={cx('flex flex-col items-center gap-1.5 rounded-tag px-2 py-3 text-[13.5px] font-medium', isActive(item.href) ? 'bg-denim-soft text-denim-strong' : 'text-body hover:bg-subtle')}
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
