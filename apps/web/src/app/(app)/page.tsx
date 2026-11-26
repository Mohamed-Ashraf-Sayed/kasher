'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import useSWR from 'swr';
import { ArrowDown, ArrowUp, ChevronLeft, Download, Info, PackageCheck, Receipt, Search, ShoppingBag, Wallet } from 'lucide-react';
import { download, fetcher } from '@/lib/api';
import { daysAgoIso, daysLeft, daysText, egp, formatDateTime, num, orderNumber, paymentLabels, saleNumber, todayIso } from '@/lib/format';
import type { PaymentMethod, Variant } from '@/lib/types';
import { Badge, Empty, Loading, Select, Swatch, Tabs, cx, useAction } from '@/components/ui';
import { CapsuleBars, SegmentGauge } from '@/components/charts';
import { useUser } from '@/components/shell';

interface Day {
  date: string;
  store: number;
  online: number;
  invoices: number;
  orders: number;
}

type SaleStatus = 'COMPLETED' | 'PARTIAL' | 'RETURNED';

interface Dashboard {
  days: number;
  series: Day[];
  previous: Day[];
  monthly: { month: string; store: number; online: number }[];
  target: { month: string; sales: number; goal: number };
  recentSales: { id: string; seq: number; createdAt: string; customer: string | null; phone: string | null; cashier: string; summary: string; pieces: number; total: number; paymentMethod: PaymentMethod; status: SaleStatus }[];
  pipeline: { new: number; shipping: number; inWindow: number; closed: number; returned: number };
  endingSoon: { id: string; seq: number; customerName: string; total: string; deliveredAt: string | null; returnDeadline: string | null; pieces: number }[];
  lowStock: (Variant & { product: { name: string; modelCode: string } })[];
  lowStockCount: number;
  lowStockThreshold: number;
  piecesInStock: number;
  showMoney: boolean;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const change = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null);
const monthName = (iso: string) => new Intl.DateTimeFormat('ar-EG', { month: 'short' }).format(new Date(iso));
const dayName = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric' }).format(new Date(iso));

const card = 'rounded-card bg-surface shadow-xs';
const th = 'px-4 py-3 text-start text-[13px] font-medium text-muted whitespace-nowrap first:rounded-s-[12px] last:rounded-e-[12px]';
const td = 'border-b border-line px-4 py-4 align-middle text-[14px]';

const ranges = [
  { value: '7', label: 'آخر 7 أيام' },
  { value: '30', label: 'آخر 30 يوم' },
  { value: '90', label: 'آخر 90 يوم' },
];

export default function DashboardPage() {
  const user = useUser();
  const [range, setRange] = useState('30');
  const { busy, run } = useAction();
  const { data } = useSWR<Dashboard>(`/dashboard?days=${range}`, fetcher, { refreshInterval: 60_000, keepPreviousData: true });
  const canExport = user.capabilities.includes('reports');

  return (
    <div className="mx-auto max-w-[96rem] px-4 pb-6 lg:px-0">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-ink">أهلاً بيك، {user.name || '…'}!</h1>
          <p className="mt-1 text-[15px] text-muted">{new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}</p>
        </div>
        {data?.showMoney && (
          <div className="flex items-center gap-2">
            <Select aria-label="الفترة" value={range} onChange={(event) => setRange(event.target.value)} className="h-11 w-auto! rounded-[12px] ps-4 pe-9 text-[14px] font-medium">
              {ranges.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {canExport && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => download(`/export/sales.xlsx?from=${daysAgoIso(Number(range) - 1)}&to=${todayIso()}`, `vero-sales-${range}d.xlsx`))}
                className="flex h-11 items-center gap-2 rounded-[12px] border border-line-strong bg-surface px-4 text-[14px] font-medium text-ink transition-colors hover:bg-subtle disabled:opacity-60"
              >
                <Download className="size-[18px]" aria-hidden />
                تصدير
              </button>
            )}
          </div>
        )}
      </header>
      {!data ? <Loading /> : data.showMoney ? <Overview data={data} /> : <StockOnly data={data} />}
    </div>
  );
}

function Delta({ value }: { value: number | null }) {
  if (value === null) return <p className="text-[13px] text-muted">مفيش مقارنة بالفترة السابقة</p>;
  const up = value >= 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted">
      <span dir="ltr" className={cx('num inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[12px] font-medium', up ? 'bg-ok-soft text-ok' : 'bg-selvedge-soft text-selvedge')}>
        <Icon className="size-3" strokeWidth={2.4} aria-hidden />
        {Math.abs(value) > 999 ? '999+' : Math.abs(value).toFixed(1)}%
      </span>
      عن الفترة السابقة
    </p>
  );
}

function Kpi({ icon: Icon, label, hint, value, delta, accent }: { icon: ComponentType<{ className?: string; strokeWidth?: number }>; label: string; hint: string; value: string; delta: number | null; accent?: boolean }) {
  return (
    <article className={cx(card, 'p-5')}>
      <div className="flex items-center gap-3">
        <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-full', accent ? 'bg-denim text-white' : 'bg-subtle text-ink')}>
          <Icon className="size-5" strokeWidth={1.8} />
        </span>
        <h3 className="flex-1 text-[16px] font-medium text-ink">{label}</h3>
        <span title={hint} className="text-faint">
          <Info className="size-[18px]" aria-label={hint} />
        </span>
      </div>
      <p className="num mt-4 text-[32px] leading-10 font-medium tracking-tight text-ink">{value}</p>
      <div className="mt-3">
        <Delta value={delta} />
      </div>
    </article>
  );
}

const SeeAll = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex items-center gap-0.5 text-[14px] font-medium text-denim hover:text-denim-strong">
    {children}
    <ChevronLeft className="size-4" aria-hidden />
  </Link>
);

function Money({ value, size = 'lg' }: { value: number; size?: 'lg' | 'md' }) {
  const [whole, cents] = value.toFixed(2).split('.');
  return (
    <span className={cx('num font-semibold tracking-tight text-ink', size === 'lg' ? 'text-[38px] leading-[44px]' : 'text-[18px]')}>
      {num(Number(whole))}
      <span className="text-faint">.{cents}</span>
      <span className={cx('ms-1.5 font-medium text-muted', size === 'lg' ? 'text-[18px]' : 'text-[13px]')}>ج.م</span>
    </span>
  );
}

const statusBadge: Record<SaleStatus, { tone: 'ok' | 'warn' | 'alert'; label: string }> = {
  COMPLETED: { tone: 'ok', label: 'مكتملة' },
  PARTIAL: { tone: 'warn', label: 'مرتجع جزئي' },
  RETURNED: { tone: 'alert', label: 'مرتجعة' },
};

function Overview({ data }: { data: Dashboard }) {
  const [view, setView] = useState<'monthly' | 'daily'>('daily');
  const [query, setQuery] = useState('');
  const [method, setMethod] = useState<'ALL' | PaymentMethod>('ALL');

  const totals = useMemo(() => {
    const of = (days: Day[]) => {
      const store = sum(days.map((day) => day.store));
      const online = sum(days.map((day) => day.online));
      const invoices = sum(days.map((day) => day.invoices));
      return { sales: store + online, invoices, orders: sum(days.map((day) => day.orders)), average: invoices ? store / invoices : 0 };
    };
    return { now: of(data.series), before: of(data.previous) };
  }, [data]);

  const points =
    view === 'monthly'
      ? data.monthly.map((month) => ({ label: monthName(month.month), value: month.store + month.online }))
      : data.series.slice(-14).map((day) => ({ label: dayName(day.date), value: day.store + day.online }));
  const highlight = points.length - 1;
  const chartTotal = view === 'monthly' ? data.target.sales : sum(data.series.slice(-14).map((day) => day.store + day.online));
  const lastPrevious = view === 'monthly' ? data.monthly[10].store + data.monthly[10].online : sum(data.previous.slice(-14).map((day) => day.store + day.online));
  const chartDelta = change(chartTotal, lastPrevious);

  const progress = data.target.goal > 0 ? data.target.sales / data.target.goal : 0;

  const sales = data.recentSales.filter(
    (sale) =>
      (method === 'ALL' || sale.paymentMethod === method) &&
      (!query.trim() || `${sale.seq} ${sale.summary} ${sale.customer ?? ''} ${sale.phone ?? ''} ${sale.cashier}`.includes(query.trim())),
  );

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Wallet} accent label="إجمالي المبيعات" hint="المحل والأونلاين في الفترة المختارة" value={egp(Math.round(totals.now.sales))} delta={change(totals.now.sales, totals.before.sales)} />
        <Kpi icon={Receipt} label="فواتير المحل" hint="عدد فواتير البيع في المحل" value={num(totals.now.invoices)} delta={change(totals.now.invoices, totals.before.invoices)} />
        <Kpi icon={ShoppingBag} label="طلبات الأونلاين" hint="طلبات الموقع غير الملغية" value={num(totals.now.orders)} delta={change(totals.now.orders, totals.before.orders)} />
        <Kpi icon={PackageCheck} label="متوسط الفاتورة" hint="مبيعات المحل مقسومة على عدد الفواتير" value={egp(Math.round(totals.now.average))} delta={change(totals.now.average, totals.before.average)} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)]">
        <section className={cx(card, 'p-6')}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="text-[18px] font-semibold text-ink">تحليل المبيعات</h2>
            <Tabs
              value={view}
              onChange={setView}
              label="عرض الرسم"
              items={[
                { value: 'daily', label: 'يومي' },
                { value: 'monthly', label: 'شهري' },
              ]}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Money value={chartTotal} />
              {chartDelta !== null && (
                <span dir="ltr" className={cx('num inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[12px] font-medium', chartDelta >= 0 ? 'bg-ok-soft text-ok' : 'bg-selvedge-soft text-selvedge')}>
                  {chartDelta >= 0 ? <ArrowUp className="size-3" strokeWidth={2.4} /> : <ArrowDown className="size-3" strokeWidth={2.4} />}
                  {Math.abs(chartDelta) > 999 ? '999+' : Math.abs(chartDelta).toFixed(1)}%
                </span>
              )}
            </div>
            <ul className="flex items-center gap-4 text-[13px] text-body">
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-denim" aria-hidden />
                {view === 'monthly' ? 'الشهر ده' : 'النهارده'}
              </li>
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-[#dfe3ea]" aria-hidden />
                {view === 'monthly' ? 'الشهور اللي فاتت' : 'الأيام اللي فاتت'}
              </li>
            </ul>
          </div>
          <div className="mt-5">
            <CapsuleBars points={points} highlight={highlight} format={(value) => egp(value)} />
          </div>
        </section>

        <section className={cx(card, 'flex flex-col p-6')}>
          <div className="flex items-center justify-between">
            <h2 className="text-[18px] font-semibold text-ink">هدف الشهر</h2>
            <span className="text-[13px] text-muted">{new Intl.DateTimeFormat('ar-EG', { month: 'long' }).format(new Date(data.target.month))}</span>
          </div>
          <div className="mt-4 flex-1">
            <SegmentGauge value={progress} label="من هدف المبيعات" />
          </div>
          <div className="mt-6 flex items-end justify-between gap-3">
            <div>
              <p className="text-[13px] text-muted">المبيعات</p>
              <Money value={data.target.sales} size="md" />
            </div>
            <p className="text-[13px] text-muted">
              الهدف <span className="num text-[18px] font-semibold text-ink">{egp(data.target.goal)}</span>
            </p>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-canvas">
            <div className="h-full rounded-full bg-denim transition-[width] duration-700" style={{ width: `${Math.min(100, progress * 100)}%` }} />
          </div>
        </section>
      </div>

      <section className={cx(card, 'p-4 sm:p-5')}>
        <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-subtle p-3">
          <h2 className="me-auto ps-2 text-[18px] font-semibold text-ink">آخر المبيعات</h2>
          <label className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-line-strong bg-surface px-3 text-muted focus-within:border-denim sm:w-64">
            <Search className="size-[18px] shrink-0" aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="بحث" aria-label="ابحث في آخر المبيعات" className="w-full bg-transparent text-[14px] text-ink placeholder:text-muted focus:outline-none" />
          </label>
          <Select aria-label="طريقة الدفع" value={method} onChange={(event) => setMethod(event.target.value as 'ALL' | PaymentMethod)} className="w-auto! pe-9 font-medium">
            <option value="ALL">كل طرق الدفع</option>
            {(Object.keys(paymentLabels) as PaymentMethod[]).map((key) => (
              <option key={key} value={key}>
                {paymentLabels[key]}
              </option>
            ))}
          </Select>
          <SeeAll href="/sales">كل الفواتير</SeeAll>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] border-separate border-spacing-0">
            <thead>
              <tr className="bg-subtle">
                <th scope="col" className={th}>رقم الفاتورة</th>
                <th scope="col" className={th}>التاريخ</th>
                <th scope="col" className={th}>العميل</th>
                <th scope="col" className={th}>الأصناف</th>
                <th scope="col" className={th}>الحالة</th>
                <th scope="col" className={th}>القطع</th>
                <th scope="col" className={cx(th, 'text-end')}>الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[14px] text-muted">مفيش فواتير بالبحث ده</td>
                </tr>
              ) : (
                sales.map((sale) => (
                  <tr key={sale.id} className="hover:bg-hover">
                    <td className={td}>
                      <span dir="ltr" className="num font-medium text-ink">{saleNumber(sale.seq)}</span>
                    </td>
                    <td className={cx(td, 'num whitespace-nowrap text-body')}>{formatDateTime(sale.createdAt)}</td>
                    <td className={cx(td, 'text-ink')}>{sale.customer ?? <span className="text-muted">عميل المحل</span>}</td>
                    <td className={cx(td, 'max-w-[16rem] truncate text-body')}>{sale.summary}</td>
                    <td className={td}>
                      <Badge tone={statusBadge[sale.status].tone}>{statusBadge[sale.status].label}</Badge>
                    </td>
                    <td className={cx(td, 'whitespace-nowrap text-body')}>
                      <span className="num">{num(sale.pieces)}</span> قطعة
                    </td>
                    <td className={cx(td, 'num text-end font-medium whitespace-nowrap text-ink')}>{egp(sale.total)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <ReturnWindows data={data} />
        <LowStock data={data} />
      </div>
    </div>
  );
}

function ListCard({ title, hint, action, children }: { title: string; hint: string; action: ReactNode; children: ReactNode }) {
  return (
    <section className={cx(card, 'p-6')}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-semibold text-ink">{title}</h2>
          <p className="text-[13px] text-muted">{hint}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function ReturnWindows({ data }: { data: Dashboard }) {
  return (
    <ListCard title="طلبات في فترة المرتجع" hint="الأقرب للإغلاق أولاً" action={<SeeAll href="/orders?tab=window">الطلبات</SeeAll>}>
      {data.endingSoon.length === 0 ? (
        <Empty title="مفيش طلبات في فترة المرتجع" />
      ) : (
        <ul className="divide-y divide-line">
          {data.endingSoon.map((order) => {
            const left = order.returnDeadline ? daysLeft(order.returnDeadline) : 0;
            const span = order.deliveredAt && order.returnDeadline ? new Date(order.returnDeadline).getTime() - new Date(order.deliveredAt).getTime() : 0;
            const progress = span > 0 ? Math.min(1, Math.max(0, (Date.now() - new Date(order.deliveredAt!).getTime()) / span)) : 1;
            const urgent = left <= 2;
            return (
              <li key={order.id} className="flex items-center gap-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium text-ink">{order.customerName}</p>
                  <p className="text-[13px] text-muted">
                    <span dir="ltr" className="num">{orderNumber(order.seq)}</span>، <span className="num">{num(order.pieces)}</span> قطعة
                  </p>
                </div>
                <div className="w-40">
                  <p className={cx('text-[13px] font-medium', urgent ? 'text-warn' : 'text-body')}>{left === 0 ? 'آخر يوم' : `فاضل ${daysText(left)}`}</p>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas">
                    <div className={cx('h-full rounded-full', urgent ? 'bg-warn' : 'bg-denim')} style={{ width: `${progress * 100}%` }} />
                  </div>
                </div>
                <p className="num w-24 text-end text-[15px] font-medium text-ink">{egp(order.total)}</p>
              </li>
            );
          })}
        </ul>
      )}
    </ListCard>
  );
}

function LowStock({ data }: { data: Dashboard }) {
  return (
    <ListCard title="مخزون قرب يخلص" hint={`${num(data.lowStockCount)} قطعة عند ${num(data.lowStockThreshold)} أو أقل`} action={<SeeAll href="/products">الموديلات</SeeAll>}>
      {data.lowStock.length === 0 ? (
        <Empty title="كل المقاسات متوفرة" />
      ) : (
        <ul className="divide-y divide-line">
          {data.lowStock.map((variant) => (
            <li key={variant.id} className="flex items-center gap-4 py-3.5">
              <Swatch hex={variant.colorHex} size={30} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium text-ink">{variant.product.name}</p>
                <p className="text-[13px] text-muted">
                  {variant.color}، مقاس <span className="num">{variant.size}</span>
                </p>
              </div>
              <Badge tone={variant.quantity <= 0 ? 'alert' : 'warn'}>{variant.quantity <= 0 ? 'خلص' : `${num(variant.quantity)} باقي`}</Badge>
            </li>
          ))}
        </ul>
      )}
    </ListCard>
  );
}

/** The home screen for accounts that do not handle money. */
function StockOnly({ data }: { data: Dashboard }) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {[
          ['قطع في المخزن', num(data.piecesInStock), 'كل الموديلات المتاحة للبيع'],
          ['قطع قربت تخلص', num(data.lowStockCount), `عند ${num(data.lowStockThreshold)} أو أقل`],
        ].map(([label, value, hint]) => (
          <article key={label} className={cx(card, 'p-5')}>
            <h3 className="text-[16px] font-medium text-ink">{label}</h3>
            <p className="num mt-3 text-[32px] leading-10 font-medium tracking-tight text-ink">{value}</p>
            <p className="mt-2 text-[13px] text-muted">{hint}</p>
          </article>
        ))}
      </div>
      <LowStock data={data} />
    </div>
  );
}
