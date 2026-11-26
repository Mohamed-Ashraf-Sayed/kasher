'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { fetcher } from '@/lib/api';
import { daysLeft, daysText, egp, num, orderNumber, weekday } from '@/lib/format';
import type { OnlineOrder, Variant } from '@/lib/types';
import { Empty, Loading, PageHeader, Panel, Swatch, cx } from '@/components/ui';
import { useUser } from '@/components/shell';

interface Dashboard {
  today: { total: number; count: number };
  week: { date: string; total: number }[];
  orders: { new: number; shipping: number; inWindow: number };
  endingSoon: OnlineOrder[];
  lowStock: (Variant & { product: { name: string; modelCode: string } })[];
  piecesInStock: number;
}

export default function DashboardPage() {
  const user = useUser();
  const { data } = useSWR<Dashboard>('/dashboard', fetcher, { refreshInterval: 60_000 });
  if (!data) return <Loading />;

  const today = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const peak = Math.max(...data.week.map((day) => day.total), 1);
  const pipeline = [
    { label: 'مستنية تتجهّز', value: data.orders.new, href: '/orders?tab=new' },
    { label: 'مع شركة الشحن', value: data.orders.shipping, href: '/orders?tab=shipping' },
    { label: 'في فترة المرتجع', value: data.orders.inWindow, href: '/orders?tab=window' },
  ];

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-8">
      <PageHeader title={`أهلاً ${user.name}`} description={today} />

      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <Panel className="p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-muted">مبيعات المحل النهارده</h2>
              <p className="num mt-1 text-5xl font-semibold tracking-tight">{egp(data.today.total)}</p>
              <p className="mt-1 text-muted">{data.today.count === 0 ? 'لسه مفيش فواتير' : `${num(data.today.count)} فاتورة`}</p>
            </div>
            <p className="text-sm text-muted">
              في المخزن <span className="num font-semibold text-ink">{num(data.piecesInStock)}</span> قطعة
            </p>
          </div>
          <ol className="mt-8 flex h-36 items-end gap-2" aria-label="مبيعات آخر 7 أيام">
            {data.week.map((day, index) => {
              const isToday = index === data.week.length - 1;
              return (
                <li key={day.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5" title={egp(day.total)}>
                  <span className="num text-xs text-muted">{day.total > 0 ? num(day.total) : ''}</span>
                  <span
                    className={cx('w-full rounded-t-tag', isToday ? 'bg-denim' : 'bg-denim-soft')}
                    style={{ height: `${Math.max(2, (day.total / peak) * 100)}%` }}
                  />
                  <span className={cx('text-xs', isToday ? 'font-semibold text-ink' : 'text-muted')}>{isToday ? 'النهارده' : weekday(day.date)}</span>
                </li>
              );
            })}
          </ol>
        </Panel>

        <Panel className="p-6">
          <h2 className="text-sm font-medium text-muted">طلبات الأونلاين</h2>
          <ol className="mt-3">
            {pipeline.map((step, index) => (
              <li key={step.label}>
                <Link href={step.href} className="group flex items-center gap-4 rounded-tag px-2 py-3 hover:bg-canvas">
                  <span className={cx('num w-12 text-4xl font-semibold', index === 0 && step.value > 0 ? 'text-selvedge' : 'text-ink')}>{step.value}</span>
                  <span className="flex-1 text-lg">{step.label}</span>
                </Link>
                {index < pipeline.length - 1 && <span className="ms-7 block h-3 w-px bg-line" aria-hidden />}
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel>
          <h2 className="border-b border-line px-5 py-3.5 font-semibold">فترة المرتجع هتخلص قريب</h2>
          {data.endingSoon.length === 0 ? (
            <Empty title="مفيش طلبات في فترة المرتجع" />
          ) : (
            <ul className="divide-y divide-line">
              {data.endingSoon.map((order) => {
                const left = order.returnDeadline ? daysLeft(order.returnDeadline) : 0;
                return (
                  <li key={order.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{order.customerName}</p>
                      <p className="flex gap-2 text-sm text-muted">
                        <span dir="ltr" className="num">{orderNumber(order.seq)}</span>
                        <span>{order.items.length} صنف</span>
                      </p>
                    </div>
                    <span className={cx('text-sm font-medium', left <= 2 ? 'text-warn' : 'text-muted')}>
                      {left === 0 ? 'آخر يوم' : `فاضل ${daysText(left)}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel>
          <h2 className="border-b border-line px-5 py-3.5 font-semibold">مقاسات قربت تخلص</h2>
          {data.lowStock.length === 0 ? (
            <Empty title="كل المقاسات متوفرة" />
          ) : (
            <ul className="divide-y divide-line">
              {data.lowStock.map((variant) => (
                <li key={variant.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{variant.product.name}</p>
                    <p className="flex items-center gap-1.5 text-sm text-muted">
                      <Swatch hex={variant.colorHex} size={11} />
                      {variant.color}
                      <span className="num rounded-tag bg-canvas px-1.5 text-xs text-ink">{variant.size}</span>
                    </p>
                  </div>
                  <span className={cx('num text-lg font-semibold', variant.quantity <= 0 ? 'text-selvedge' : 'text-warn')}>{variant.quantity}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
