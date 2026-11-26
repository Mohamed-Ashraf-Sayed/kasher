'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import { ChevronLeft, PackageCheck, Receipt } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { daysLeft, daysText, egp, num, orderNumber, paymentLabels, saleNumber, statusLabels } from '@/lib/format';
import { roleLabels, type OrderStatus, type PaymentMethod, type Variant } from '@/lib/types';
import { Badge, Empty, Loading, Panel, PanelHeader, Swatch, Tabs, cx } from '@/components/ui';
import { AreaChart, BusyHours, Donut, Ring, Sparkline, hourLabel, seriesColor } from '@/components/charts';
import { useUser } from '@/components/shell';

interface Day {
  date: string;
  store: number;
  online: number;
  invoices: number;
  orders: number;
}

interface Dashboard {
  days: number;
  series: Day[];
  previous: Day[];
  payments: { method: PaymentMethod; total: number }[];
  topModels: { name: string; quantity: number; total: number; colors: string[] }[];
  pipeline: { new: number; shipping: number; inWindow: number; closed: number; returned: number };
  heat: number[][];
  activity: { kind: 'sale' | 'order'; id: string; seq: number; title: string; by: string; amount: number; at: string }[];
  endingSoon: { id: string; seq: number; customerName: string; total: string; deliveredAt: string | null; returnDeadline: string | null; pieces: number }[];
  lowStock: (Variant & { product: { name: string; modelCode: string } })[];
  lowStockCount: number;
  lowStockThreshold: number;
  piecesInStock: number;
  showMoney: boolean;
}

type MetricId = 'sales' | 'invoices' | 'average' | 'orders';

const metrics: { id: MetricId; label: string; chart: string; pick: (day: Day) => number; money: boolean }[] = [
  { id: 'sales', label: 'المبيعات', chart: 'المبيعات يوم بيوم', pick: (day) => day.store + day.online, money: true },
  { id: 'invoices', label: 'فواتير المحل', chart: 'فواتير المحل يوم بيوم', pick: (day) => day.invoices, money: false },
  { id: 'average', label: 'متوسط الفاتورة', chart: 'متوسط الفاتورة يوم بيوم', pick: (day) => (day.invoices ? Math.round(day.store / day.invoices) : 0), money: true },
  { id: 'orders', label: 'طلبات الأونلاين', chart: 'طلبات الأونلاين يوم بيوم', pick: (day) => day.orders, money: false },
];

const ranges = [
  { value: '7', label: '7 أيام' },
  { value: '14', label: '14 يوم' },
  { value: '30', label: '30 يوم' },
  { value: '90', label: '90 يوم' },
];

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const change = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null);
const th = 'px-5 py-2 text-start text-[11px] font-medium text-faint whitespace-nowrap';
const td = 'border-t border-line px-5 py-2.5 align-middle';

function timeAgo(iso: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'دلوقتي';
  if (minutes < 60) return `من ${minutes} د`;
  if (minutes < 24 * 60) return `من ${Math.round(minutes / 60)} س`;
  return `من ${daysText(Math.round(minutes / 1440))}`;
}

export default function DashboardPage() {
  const user = useUser();
  const [range, setRange] = useState('14');
  const { data } = useSWR<Dashboard>(`/dashboard?days=${range}`, fetcher, { refreshInterval: 60_000, keepPreviousData: true });

  return (
    <div className="mx-auto max-w-[86rem] p-4 lg:p-6">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-denim to-[#22d3ee] text-[15px] font-semibold text-white" aria-hidden>
          {user.name.trim().slice(0, 1) || '·'}
        </span>
        <div className="me-auto min-w-0 leading-tight">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">أهلاً {user.name}</h1>
            {user.id && <span className="rounded-full bg-denim-soft px-1.5 py-px text-[10px] font-semibold text-denim">{roleLabels[user.role]}</span>}
          </div>
          <p className="truncate text-[12px] text-faint">
            {new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
            {data && <>، في المخزن <span className="num">{num(data.piecesInStock)}</span> قطعة</>}
          </p>
        </div>
        {data?.showMoney && <Tabs value={range} onChange={setRange} items={ranges} label="الفترة" />}
      </header>
      {!data ? <Loading /> : data.showMoney ? <Overview data={data} /> : <StockOnly data={data} />}
    </div>
  );
}

function Delta({ value, suffix = '%' }: { value: number | null; suffix?: string }) {
  if (value === null) return <p className="mt-1 text-[11.5px] text-faint">مفيش مقارنة</p>;
  const up = value >= 0;
  return (
    <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-faint">
      <span dir="ltr" className={cx('num font-medium', up ? 'text-ok' : 'text-selvedge')}>
        {up ? '▲' : '▼'} {Math.abs(value) > 999 ? '999+' : Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}
        {suffix}
      </span>
      عن السابقة
    </p>
  );
}

/** A headline number that is also a switch: pressing it puts that measure on the main chart. */
function KpiCard({ label, value, delta, spark, active, onClick, delay }: { label: string; value: string; delta: number | null; spark: number[]; active: boolean; onClick: () => void; delay: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{ animationDelay: `${delay}ms` }}
      className={cx(
        'animate-settle group relative overflow-hidden rounded-card border bg-surface p-4 text-start transition-[transform,box-shadow,border-color] outline-none hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-denim',
        active ? 'border-denim/55 shadow-[0_0_0_3px_var(--color-denim-soft),var(--shadow-xs)]' : 'border-line shadow-xs',
      )}
    >
      <span className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-muted">{label}</span>
        {active && <span className="size-1.5 rounded-full bg-denim" aria-hidden />}
      </span>
      <span className="num mt-1 block text-[26px] leading-8 font-semibold tracking-[-0.03em] text-ink">{value}</span>
      <Delta value={delta} />
      <span className="pointer-events-none absolute bottom-0 left-0 hidden opacity-70 transition-opacity group-hover:opacity-100 sm:block">
        <Sparkline values={spark} />
      </span>
    </button>
  );
}

const SeeAll = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-denim hover:text-denim-strong">
    {children}
    <ChevronLeft className="size-3.5" aria-hidden />
  </Link>
);

function Overview({ data }: { data: Dashboard }) {
  const [metric, setMetric] = useState<MetricId>('sales');
  const [compare, setCompare] = useState(true);
  const chosen = metrics.find((entry) => entry.id === metric)!;

  const totals = useMemo(() => {
    const of = (days: Day[]) => {
      const store = sum(days.map((day) => day.store));
      const online = sum(days.map((day) => day.online));
      const invoices = sum(days.map((day) => day.invoices));
      return { sales: store + online, store, online, invoices, average: invoices ? store / invoices : 0, orders: sum(days.map((day) => day.orders)) };
    };
    return { now: of(data.series), before: of(data.previous) };
  }, [data]);

  const onlineShare = totals.now.sales ? (totals.now.online / totals.now.sales) * 100 : 0;
  const onlineShareBefore = totals.before.sales ? (totals.before.online / totals.before.sales) * 100 : null;
  const display = (id: MetricId, value: number) => (metrics.find((entry) => entry.id === id)!.money ? egp(Math.round(value)) : num(value));

  const paymentsTotal = sum(data.payments.map((row) => row.total));
  const funnel = [
    { label: 'مستنية تتجهّز', value: data.pipeline.new, href: '/orders?tab=new' },
    { label: 'مع شركة الشحن', value: data.pipeline.shipping, href: '/orders?tab=shipping' },
    { label: 'في فترة المرتجع', value: data.pipeline.inWindow, href: '/orders?tab=window' },
    { label: 'اتقفلت', value: data.pipeline.closed, href: '/orders?tab=closed' },
  ];
  const funnelPeak = Math.max(1, ...funnel.map((step) => step.value));

  const heatTotal = sum(data.heat.flat());
  const busiest = useMemo(() => {
    const names = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const byDay = data.heat.map((row) => sum(row));
    const byHour = Array.from({ length: 24 }, (_, hour) => sum(data.heat.map((row) => row[hour])));
    return { day: names[byDay.indexOf(Math.max(...byDay))], hour: hourLabel(byHour.indexOf(Math.max(...byHour))) };
  }, [data.heat]);
  const topPeak = Math.max(1, ...data.topModels.map((model) => model.total));

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {metrics.map((entry, index) => (
          <KpiCard
            key={entry.id}
            label={entry.label}
            value={display(entry.id, totals.now[entry.id])}
            delta={change(totals.now[entry.id], totals.before[entry.id])}
            spark={data.series.map(entry.pick)}
            active={metric === entry.id}
            onClick={() => setMetric(entry.id)}
            delay={index * 40}
          />
        ))}
        <div className="animate-settle col-span-2 flex flex-col justify-between rounded-card border border-line bg-surface p-4 shadow-xs lg:col-span-1" style={{ animationDelay: '160ms' }}>
          <p className="text-[12px] font-medium text-muted">نصيب الأونلاين من المبيعات</p>
          <div className="mt-1 flex items-end justify-between gap-2">
            <p dir="ltr" className="num text-[26px] leading-8 font-semibold tracking-[-0.03em] text-ink">{onlineShare.toFixed(1)}%</p>
            <Ring value={onlineShare / 100} />
          </div>
          <Delta value={onlineShareBefore === null ? null : onlineShare - onlineShareBefore} suffix=" نقطة" />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel>
          <div className="flex flex-wrap items-center gap-3 px-5 pt-4">
            <div className="me-auto">
              <h2 className="text-[13px] font-semibold text-ink">{chosen.chart}</h2>
              <p className="text-[11.5px] text-faint">المحل والأونلاين، آخر {daysText(data.days)}</p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted">
              <button
                type="button"
                role="switch"
                aria-checked={compare}
                onClick={() => setCompare(!compare)}
                className={cx('relative h-[18px] w-8 rounded-full transition-colors', compare ? 'bg-denim' : 'bg-line-strong')}
              >
                <span className={cx('absolute top-0.5 size-3.5 rounded-full bg-white shadow transition-[inset-inline-start]', compare ? 'start-[16px]' : 'start-0.5')} />
              </button>
              الفترة السابقة
            </label>
          </div>
          <div className="px-2 pb-2">
            <AreaChart
              current={data.series.map(chosen.pick)}
              previous={compare ? data.previous.map(chosen.pick) : null}
              dates={data.series.map((day) => day.date)}
              format={(value) => (chosen.money ? egp(value) : num(value))}
              replayKey={`${data.days}-${metric}`}
            />
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="آخر الحركة" hint="فواتير المحل وطلبات الموقع" action={<SeeAll href="/sales">الفواتير</SeeAll>} />
          {data.activity.length === 0 ? (
            <Empty title="لسه مفيش حركة" hint="أول فاتورة أو طلب هيظهر هنا." />
          ) : (
            <ul className="px-2 pb-2">
              {data.activity.map((entry) => {
                const sale = entry.kind === 'sale';
                return (
                  <li key={entry.kind + entry.id} className="flex items-center gap-3 rounded-[10px] px-3 py-2 hover:bg-hover">
                    <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-[9px]', sale ? 'bg-denim-soft text-denim' : 'bg-ok-soft text-ok')}>
                      {sale ? <Receipt className="size-4" aria-hidden /> : <PackageCheck className="size-4" aria-hidden />}
                    </span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-[12.5px] font-medium text-ink">{entry.title}</span>
                      <span className="block truncate text-[11.5px] text-faint">
                        <span dir="ltr" className="num">{sale ? saleNumber(entry.seq) : orderNumber(entry.seq)}</span>
                        {'، '}
                        {sale ? entry.by : statusLabels[entry.by as OrderStatus]}
                      </span>
                    </span>
                    <span className="text-end leading-tight">
                      <span className="num block text-[12.5px] font-semibold text-ink">{num(entry.amount)}</span>
                      <span className="block text-[10.5px] text-faint">{timeAgo(entry.at)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel>
          <PanelHeader title="مسار طلبات الأونلاين" hint="كل طلب واقف فين دلوقتي" action={<SeeAll href="/orders">الطلبات</SeeAll>} />
          <div className="flex flex-col gap-3 px-5 pt-1 pb-5">
            {funnel.map((step, index) => (
              <Link key={step.label} href={step.href} className="group block">
                <span className="mb-1.5 flex items-baseline justify-between text-[12px]">
                  <span className="text-muted group-hover:text-ink">{step.label}</span>
                  <span className="num font-semibold text-ink">{num(step.value)}</span>
                </span>
                <span className="block h-[22px] overflow-hidden rounded-[6px] bg-hover">
                  <span
                    key={data.days}
                    className="animate-grow block h-full rounded-[6px]"
                    style={{
                      width: `${Math.max(2, (step.value / funnelPeak) * 100)}%`,
                      animationDelay: `${index * 70}ms`,
                      background: `linear-gradient(270deg, var(--color-denim), color-mix(in srgb, var(--color-denim) ${100 - index * 18}%, #22d3ee))`,
                      opacity: 1 - index * 0.12,
                    }}
                  />
                </span>
              </Link>
            ))}
            {data.pipeline.returned > 0 && (
              <p className="text-[11.5px] text-faint">
                ورجع بالكامل <span className="num font-medium text-body">{num(data.pipeline.returned)}</span> طلب
              </p>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="طرق الدفع" hint={`مبيعات المحل في آخر ${daysText(data.days)}`} />
          {data.payments.length === 0 ? (
            <Empty title="مفيش مبيعات في الفترة دي" />
          ) : (
            <div className="flex items-center gap-5 px-5 pt-1 pb-5">
              <Donut values={data.payments.map((row) => row.total)} total={num(Math.round(paymentsTotal))} label="ج.م" />
              <ul className="min-w-0 flex-1 space-y-2.5">
                {data.payments.map((row, index) => (
                  <li key={row.method} className="flex items-center gap-2 text-[12.5px]">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: seriesColor(index) }} aria-hidden />
                    <span className="flex-1 truncate text-body">{paymentLabels[row.method]}</span>
                    <span className="num text-faint">{num(row.total)}</span>
                    <span dir="ltr" className="num w-9 text-end font-semibold text-ink">{paymentsTotal ? Math.round((row.total / paymentsTotal) * 100) : 0}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <Panel>
          <PanelHeader title="ساعات الذروة" hint="فواتير المحل في آخر 4 أسابيع" />
          <div className="px-5 pt-1 pb-5">
            <BusyHours heat={data.heat} />
            <dl className="mt-3 grid grid-cols-3 gap-2">
              {[
                ['الفواتير', num(heatTotal)],
                ['أزحم يوم', heatTotal ? busiest.day : '—'],
                ['ساعة الذروة', heatTotal ? busiest.hour : '—'],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[10px] border border-line bg-subtle px-2.5 py-2">
                  <dt className="text-[10.5px] text-faint">{label}</dt>
                  <dd className="num mt-0.5 truncate text-[13px] font-semibold text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeader title="أكتر الموديلات مبيعًا" hint={`في المحل، آخر ${daysText(data.days)}`} action={<SeeAll href="/products">الموديلات</SeeAll>} />
        {data.topModels.length === 0 ? (
          <Empty title="مفيش مبيعات في الفترة دي" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr>
                  <th scope="col" className={th}>الموديل</th>
                  <th scope="col" className={cx(th, 'w-[36%]')}>نصيبه من المبيعات</th>
                  <th scope="col" className={cx(th, 'text-end')}>القطع</th>
                  <th scope="col" className={cx(th, 'text-end')}>المبيعات</th>
                </tr>
              </thead>
              <tbody>
                {data.topModels.map((model, index) => (
                  <tr key={model.name} className="hover:bg-hover">
                    <td className={td}>
                      <span className="flex items-center gap-3">
                        <span className="num w-4 text-[11px] text-faint">{index + 1}</span>
                        <span className="flex size-7 shrink-0 overflow-hidden rounded-[7px] ring-1 ring-line" aria-hidden>
                          {(model.colors.length ? model.colors : ['#c9ced8']).map((hex) => (
                            <span key={hex} className="h-full flex-1" style={{ background: hex }} />
                          ))}
                        </span>
                        <span className="truncate font-medium text-ink">{model.name}</span>
                      </span>
                    </td>
                    <td className={td}>
                      <span className="block h-1.5 overflow-hidden rounded-full bg-hover">
                        <span className="animate-grow block h-full rounded-full bg-denim" style={{ width: `${(model.total / topPeak) * 100}%`, animationDelay: `${index * 50}ms` }} />
                      </span>
                    </td>
                    <td className={cx(td, 'num text-end text-body')}>{num(model.quantity)}</td>
                    <td className={cx(td, 'num text-end font-semibold whitespace-nowrap text-ink')}>{egp(model.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <ReturnWindows data={data} />
        <LowStock data={data} />
      </div>
    </div>
  );
}

function ReturnWindows({ data }: { data: Dashboard }) {
  return (
    <Panel>
      <PanelHeader title="طلبات في فترة المرتجع" hint="الأقرب للإغلاق أولاً" action={<SeeAll href="/orders?tab=window">كل الطلبات</SeeAll>} />
      {data.endingSoon.length === 0 ? (
        <Empty title="مفيش طلبات في فترة المرتجع" hint="الطلب بيفضل معلّق هنا من يوم التسليم لحد ما فترة المرتجع تخلص." />
      ) : (
        <table className="w-full text-[12.5px]">
          <thead>
            <tr>
              <th scope="col" className={th}>العميل</th>
              <th scope="col" className={th}>فاضل</th>
              <th scope="col" className={cx(th, 'text-end')}>القيمة</th>
            </tr>
          </thead>
          <tbody>
            {data.endingSoon.map((order) => {
              const left = order.returnDeadline ? daysLeft(order.returnDeadline) : 0;
              const span = order.deliveredAt && order.returnDeadline ? new Date(order.returnDeadline).getTime() - new Date(order.deliveredAt).getTime() : 0;
              const progress = span > 0 ? Math.min(1, Math.max(0, (Date.now() - new Date(order.deliveredAt!).getTime()) / span)) : 1;
              const urgent = left <= 2;
              return (
                <tr key={order.id} className="hover:bg-hover">
                  <td className={td}>
                    <span className="block font-medium text-ink">{order.customerName}</span>
                    <span className="text-[11.5px] text-faint">
                      <span dir="ltr" className="num">{orderNumber(order.seq)}</span>، <span className="num">{num(order.pieces)}</span> قطعة
                    </span>
                  </td>
                  <td className={cx(td, 'w-[38%]')}>
                    <span className={cx('font-medium', urgent ? 'text-warn' : 'text-body')}>{left === 0 ? 'آخر يوم' : daysText(left)}</span>
                    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="المنقضي من فترة المرتجع">
                      <span className={cx('block h-full rounded-full', urgent ? 'bg-warn' : 'bg-denim')} style={{ width: `${progress * 100}%` }} />
                    </span>
                  </td>
                  <td className={cx(td, 'num text-end font-semibold whitespace-nowrap text-ink')}>{egp(order.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function LowStock({ data }: { data: Dashboard }) {
  return (
    <Panel>
      <PanelHeader
        title="مخزون قرب يخلص"
        hint={`${num(data.lowStockCount)} قطعة عند ${num(data.lowStockThreshold)} أو أقل`}
        action={<SeeAll href="/products">الموديلات</SeeAll>}
      />
      {data.lowStock.length === 0 ? (
        <Empty title="كل المقاسات متوفرة" />
      ) : (
        <table className="w-full text-[12.5px]">
          <thead>
            <tr>
              <th scope="col" className={th}>الموديل</th>
              <th scope="col" className={th}>اللون والمقاس</th>
              <th scope="col" className={cx(th, 'text-end')}>المتاح</th>
            </tr>
          </thead>
          <tbody>
            {data.lowStock.map((variant) => (
              <tr key={variant.id} className="hover:bg-hover">
                <td className={td}>
                  <span className="block font-medium text-ink">{variant.product.name}</span>
                  <span dir="ltr" className="num block text-end text-[11.5px] text-faint">{variant.product.modelCode}</span>
                </td>
                <td className={td}>
                  <span className="flex items-center gap-2 text-body">
                    <Swatch hex={variant.colorHex} size={12} />
                    {variant.color}
                    <span className="num rounded-md bg-subtle px-1.5 py-px text-[11px] font-medium text-body ring-1 ring-line ring-inset">{variant.size}</span>
                  </span>
                </td>
                <td className={cx(td, 'text-end')}>
                  <Badge tone={variant.quantity <= 0 ? 'alert' : 'warn'}>{variant.quantity <= 0 ? 'خلص' : `${num(variant.quantity)} باقي`}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

/** The home screen for accounts that do not handle money. */
function StockOnly({ data }: { data: Dashboard }) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          ['قطع في المخزن', num(data.piecesInStock), 'كل الموديلات المتاحة للبيع'],
          ['قطع قربت تخلص', num(data.lowStockCount), `عند ${num(data.lowStockThreshold)} أو أقل`],
        ].map(([label, value, hint]) => (
          <div key={label} className="rounded-card border border-line bg-surface p-4 shadow-xs">
            <p className="text-[12px] font-medium text-muted">{label}</p>
            <p className="num mt-1 text-[26px] leading-8 font-semibold tracking-[-0.03em] text-ink">{value}</p>
            <p className="mt-1 text-[11.5px] text-faint">{hint}</p>
          </div>
        ))}
      </div>
      <LowStock data={data} />
    </div>
  );
}
