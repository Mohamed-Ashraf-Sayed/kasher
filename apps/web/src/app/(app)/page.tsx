'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import { ArrowDownRight, ArrowUpRight, ChevronLeft } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { daysLeft, daysText, egp, num, orderNumber, paymentLabels, saleNumber } from '@/lib/format';
import type { PaymentMethod, Variant } from '@/lib/types';
import { Badge, Empty, Loading, Panel, PanelHeader, Swatch, cx } from '@/components/ui';
import { ChartLegend, SalesChart, Sparkline, type DayPoint } from '@/components/charts';
import { useUser } from '@/components/shell';

interface Dashboard {
  today: { store: number; online: number; invoices: number; average: number };
  yesterday: { store: number; online: number; invoices: number };
  week: { total: number; previous: number };
  series: (DayPoint & { invoices: number })[];
  payments: { method: PaymentMethod; total: number }[];
  topModels: { name: string; quantity: number; total: number }[];
  orders: { new: number; shipping: number; inWindow: number };
  endingSoon: { id: string; seq: number; customerName: string; total: string; deliveredAt: string | null; returnDeadline: string | null; pieces: number }[];
  lowStock: (Variant & { product: { name: string; modelCode: string } })[];
  lowStockCount: number;
  lowStockThreshold: number;
  piecesInStock: number;
  recentSales: { id: string; seq: number; total: string; paymentMethod: PaymentMethod; createdAt: string; cashier: { name: string }; pieces: number; summary: string }[];
  showMoney: boolean;
}

const th = 'border-b border-line bg-subtle px-5 py-2.5 text-start text-xs font-medium text-muted whitespace-nowrap';
const td = 'px-5 py-3 align-middle';
const time = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

export default function DashboardPage() {
  const user = useUser();
  const { data } = useSWR<Dashboard>('/dashboard', fetcher, { refreshInterval: 60_000 });
  const today = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  return (
    <div className="mx-auto max-w-[84rem] p-4 lg:p-6">
      <header className="mb-5">
        <h1 className="text-xl font-semibold text-ink">أهلاً {user.name}</h1>
        <p className="mt-0.5 text-sm text-muted">{today}</p>
      </header>
      {!data ? <Loading /> : data.showMoney ? <Overview data={data} /> : <StockOnly data={data} />}
    </div>
  );
}

/** Change against a comparison period, as a small coloured chip. Hidden when there is nothing to compare with. */
function Delta({ now, before, label }: { now: number; before: number; label: string }) {
  if (before <= 0) return <span className="text-xs text-faint">مفيش مقارنة {label}</span>;
  const change = ((now - before) / before) * 100;
  const up = change >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted">
      <span dir="ltr" className={cx('num inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold', up ? 'bg-ok-soft text-ok' : 'bg-selvedge-soft text-selvedge')}>
        <Icon className="size-3" aria-hidden />
        {Math.abs(change) > 999 ? '999+' : num(Math.abs(Math.round(change)))}%
      </span>
      {label}
    </span>
  );
}

function Stat({ label, value, footer, aside, href }: { label: string; value: string; footer: ReactNode; aside?: ReactNode; href?: string }) {
  const body = (
    <>
      <p className="text-[13px] font-medium text-muted">{label}</p>
      <div className="mt-2 flex items-end justify-between gap-3">
        <p className="num text-[26px] leading-8 font-semibold tracking-tight text-ink">{value}</p>
        {aside}
      </div>
      <div className="mt-3 min-h-5">{footer}</div>
    </>
  );
  const frame = 'block rounded-xl border border-line bg-surface p-5 shadow-xs';
  return href ? (
    <Link href={href} className={cx(frame, 'transition-colors hover:border-line-strong')}>
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}

const SeeAll = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-denim hover:text-denim-strong">
    {children}
    <ChevronLeft className="size-4" aria-hidden />
  </Link>
);

function Overview({ data }: { data: Dashboard }) {
  const todayTotal = data.today.store + data.today.online;
  const yesterdayTotal = data.yesterday.store + data.yesterday.online;
  const week = data.series.slice(-7);
  const paymentsTotal = data.payments.reduce((sum, row) => sum + row.total, 0);
  const topPeak = Math.max(...data.topModels.map((model) => model.total), 1);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="مبيعات النهارده"
          value={egp(todayTotal)}
          aside={<Sparkline values={week.map((day) => day.store + day.online)} />}
          footer={<Delta now={todayTotal} before={yesterdayTotal} label="عن امبارح" />}
        />
        <Stat
          label="فواتير المحل النهارده"
          value={num(data.today.invoices)}
          aside={<Sparkline values={week.map((day) => day.invoices)} />}
          footer={
            <span className="text-xs text-muted">
              متوسط الفاتورة <span className="num font-semibold text-body">{egp(data.today.average)}</span>
            </span>
          }
        />
        <Stat label="مبيعات آخر 7 أيام" value={egp(data.week.total)} footer={<Delta now={data.week.total} before={data.week.previous} label="عن الأسبوع اللي قبله" />} />
        <Stat
          label="طلبات أونلاين مستنية تتجهّز"
          value={num(data.orders.new)}
          href="/orders?tab=new"
          aside={data.orders.new > 0 ? <Badge tone="alert">محتاجة تصرّف</Badge> : <Badge tone="ok">مفيش متأخر</Badge>}
          footer={
            <span className="text-xs text-muted">
              <span className="num font-semibold text-body">{num(data.orders.shipping)}</span> مع الشحن، و<span className="num font-semibold text-body">{num(data.orders.inWindow)}</span> في فترة المرتجع
            </span>
          }
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel>
          <PanelHeader title="المبيعات اليومية" hint="آخر 14 يوم، المحل والأونلاين" action={<ChartLegend />} />
          <div className="px-3 pt-4 pb-2 sm:px-5">
            <SalesChart series={data.series} />
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="طرق الدفع" hint="مبيعات المحل في آخر 7 أيام" />
          {data.payments.length === 0 ? (
            <Empty title="مفيش مبيعات في آخر 7 أيام" />
          ) : (
            <ul className="space-y-4 p-5">
              {data.payments.map((row) => {
                const share = paymentsTotal ? row.total / paymentsTotal : 0;
                return (
                  <li key={row.method}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium text-body">{paymentLabels[row.method]}</span>
                      <span className="text-muted">
                        <span className="num font-semibold text-ink">{egp(row.total)}</span>
                        <span className="num ms-2 text-xs">{num(Math.round(share * 100))}%</span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas">
                      <div className="h-full rounded-full bg-denim" style={{ width: `${share * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel>
          <PanelHeader title="آخر الفواتير" action={<SeeAll href="/sales">كل الفواتير</SeeAll>} />
          {data.recentSales.length === 0 ? (
            <Empty title="لسه مفيش فواتير" hint="أول عملية بيع من الكاشير هتظهر هنا." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th scope="col" className={th}>الفاتورة</th>
                    <th scope="col" className={th}>الأصناف</th>
                    <th scope="col" className={th}>الكاشير</th>
                    <th scope="col" className={th}>الدفع</th>
                    <th scope="col" className={cx(th, 'text-end')}>الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.recentSales.map((sale) => (
                    <tr key={sale.id} className="hover:bg-subtle">
                      <td className={td}>
                        <span dir="ltr" className="num font-medium text-ink">{saleNumber(sale.seq)}</span>
                        <span className="num block text-xs text-muted">{time(sale.createdAt)}</span>
                      </td>
                      <td className={cx(td, 'max-w-[22rem]')}>
                        <span className="block truncate text-body">{sale.summary}</span>
                        <span className="num text-xs text-muted">{num(sale.pieces)} قطعة</span>
                      </td>
                      <td className={cx(td, 'whitespace-nowrap text-body')}>{sale.cashier.name}</td>
                      <td className={td}>
                        <Badge>{paymentLabels[sale.paymentMethod]}</Badge>
                      </td>
                      <td className={cx(td, 'num text-end font-semibold whitespace-nowrap text-ink')}>{egp(sale.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel>
          <PanelHeader title="أكتر الموديلات مبيعًا" hint="آخر 7 أيام في المحل" />
          {data.topModels.length === 0 ? (
            <Empty title="مفيش مبيعات في آخر 7 أيام" />
          ) : (
            <ol className="divide-y divide-line">
              {data.topModels.map((model, index) => (
                <li key={model.name} className="flex items-center gap-3 px-5 py-3">
                  <span className="num flex size-6 shrink-0 items-center justify-center rounded-md bg-subtle text-xs font-semibold text-muted">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{model.name}</p>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-canvas">
                      <div className="h-full rounded-full bg-denim" style={{ width: `${(model.total / topPeak) * 100}%` }} />
                    </div>
                  </div>
                  <div className="text-end">
                    <p className="num text-sm font-semibold text-ink">{egp(model.total)}</p>
                    <p className="num text-xs text-muted">{num(model.quantity)} قطعة</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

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
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th scope="col" className={th}>العميل</th>
              <th scope="col" className={th}>فاضل</th>
              <th scope="col" className={cx(th, 'text-end')}>القيمة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.endingSoon.map((order) => {
              const left = order.returnDeadline ? daysLeft(order.returnDeadline) : 0;
              const span = order.deliveredAt && order.returnDeadline ? new Date(order.returnDeadline).getTime() - new Date(order.deliveredAt).getTime() : 0;
              const progress = span > 0 ? Math.min(1, Math.max(0, (Date.now() - new Date(order.deliveredAt!).getTime()) / span)) : 1;
              const urgent = left <= 2;
              return (
                <tr key={order.id} className="hover:bg-subtle">
                  <td className={td}>
                    <span className="block font-medium text-ink">{order.customerName}</span>
                    <span className="text-xs text-muted">
                      <span dir="ltr" className="num">{orderNumber(order.seq)}</span>، <span className="num">{num(order.pieces)}</span> قطعة
                    </span>
                  </td>
                  <td className={cx(td, 'w-[38%]')}>
                    <span className={cx('text-[13px] font-medium', urgent ? 'text-warn' : 'text-body')}>{left === 0 ? 'آخر يوم' : daysText(left)}</span>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="المنقضي من فترة المرتجع">
                      <div className={cx('h-full rounded-full', urgent ? 'bg-warn' : 'bg-denim')} style={{ width: `${progress * 100}%` }} />
                    </div>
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
        hint={`${num(data.lowStockCount)} قطعة عند ${num(data.lowStockThreshold)} أو أقل، من ${num(data.piecesInStock)} في المخزن`}
        action={<SeeAll href="/products">الموديلات</SeeAll>}
      />
      {data.lowStock.length === 0 ? (
        <Empty title="كل المقاسات متوفرة" />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th scope="col" className={th}>الموديل</th>
              <th scope="col" className={th}>اللون والمقاس</th>
              <th scope="col" className={cx(th, 'text-end')}>المتاح</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.lowStock.map((variant) => (
              <tr key={variant.id} className="hover:bg-subtle">
                <td className={td}>
                  <span className="block font-medium text-ink">{variant.product.name}</span>
                  <span dir="ltr" className="num block text-end text-xs text-muted">{variant.product.modelCode}</span>
                </td>
                <td className={td}>
                  <span className="flex items-center gap-2 text-body">
                    <Swatch hex={variant.colorHex} size={12} />
                    {variant.color}
                    <span className="num rounded-md bg-subtle px-1.5 py-0.5 text-xs font-medium text-body ring-1 ring-line ring-inset">{variant.size}</span>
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
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Stat label="قطع في المخزن" value={num(data.piecesInStock)} footer={<span className="text-xs text-muted">كل الموديلات المتاحة للبيع</span>} href="/products" />
        <Stat label="قطع قربت تخلص" value={num(data.lowStockCount)} footer={<span className="text-xs text-muted">عند {num(data.lowStockThreshold)} أو أقل</span>} />
      </div>
      <LowStock data={data} />
    </div>
  );
}
