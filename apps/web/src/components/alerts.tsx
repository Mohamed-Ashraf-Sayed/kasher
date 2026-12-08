'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { Bell, Flame, PackageMinus, Snail, UserPlus, PackageCheck, TrendingUp, Undo2, type LucideIcon } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp, num } from '@/lib/format';
import { cx, useToast } from './ui';

interface AlertModel {
  id: string;
  name: string;
  modelCode: string;
  pieces: number;
  sold?: number;
  lastSoldAt?: string | null;
  daysLeft?: number;
}

export interface Alerts {
  thresholds: { fastSellPieces: number; lowModelPieces: number; staleDays: number };
  fast: AlertModel[];
  low: AlertModel[];
  lowCount: number;
  stale: AlertModel[];
  staleCount: number;
  reorder?: AlertModel[];
  webReturns?: { id: string; seq: number; order: number; customer: string; pieces: number; reason: string | null; createdAt: string }[];
  customers: {
    newToday: { id: string; name: string; phone: string }[];
    newThisMonth: number;
    newLastMonth: number;
    returningToday: { id: string; name: string; phone: string; invoices: number; today: number }[];
  } | null;
}

const SEEN_KEY = 'vero.alerts.seen';
const today = () => new Date().toLocaleDateString('en-CA');

/** One key per thing worth a look, so the bell counts only what has not been opened yet. */
function keysOf(alerts: Alerts | undefined, newOrders: number) {
  if (!alerts) return [];
  const day = today();
  return [
    ...(alerts.webReturns ?? []).map((entry) => `webreturn:${entry.id}`),
    ...(alerts.reorder ?? []).map((model) => `reorder:${model.id}:${day}`),
    ...alerts.fast.map((model) => `fast:${model.id}:${day}`),
    ...alerts.low.map((model) => `low:${model.id}:${model.pieces}`),
    ...alerts.stale.map((model) => `stale:${model.id}`),
    ...(alerts.customers?.newToday.map((customer) => `new:${customer.id}`) ?? []),
    ...(alerts.customers?.returningToday.map((customer) => `back:${customer.id}:${day}`) ?? []),
    ...(newOrders > 0 ? [`orders:${newOrders}:${day}`] : []),
  ];
}

const readSeen = (): string[] => {
  try {
    return JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '[]');
  } catch {
    return [];
  }
};

function Group({ icon: Icon, tone, title, count, children }: { icon: LucideIcon; tone: string; title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3 last:border-0">
      <h3 className="mb-2 flex items-center gap-2 text-[13.5px] font-semibold text-ink">
        <span className={cx('flex size-7 items-center justify-center rounded-[7px]', tone)}>
          <Icon className="size-4" aria-hidden />
        </span>
        {title}
        <span className="num ms-auto text-[13px] font-medium text-muted">{num(count)}</span>
      </h3>
      {children}
    </section>
  );
}

const Row = ({ name, code, children }: { name: string; code?: string; children: React.ReactNode }) => (
  <li className="flex items-baseline gap-2 py-1 text-[13.5px]">
    <span className="min-w-0 flex-1 truncate text-body">
      {name}
      {code && <span className="num ms-1.5 text-[12.5px] text-faint">{code}</span>}
    </span>
    <span className="shrink-0 text-muted">{children}</span>
  </li>
);

/** The bell in the top bar: what is selling fast, what is running out, what is not moving, and today's customers. */
export function AlertsBell({ newOrders, canSell, canReport }: { newOrders: number; canSell: boolean; canReport: boolean }) {
  const notify = useToast();
  const { data } = useSWR<Alerts>('/alerts', fetcher, { refreshInterval: 60_000 });
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);

  useEffect(() => setSeen(readSeen()), []);

  const keys = useMemo(() => keysOf(data, newOrders), [data, newOrders]);
  const unseen = keys.filter((key) => !seen.includes(key)).length;

  // Something new while the screen is open: say so once, without waiting for the bell to be opened.
  useEffect(() => {
    if (!data) return;
    const before = known.current;
    known.current = new Set(keys);
    if (!before) return;
    const fresh = keys.filter((key) => !before.has(key));
    const model = (id: string, list: AlertModel[]) => list.find((entry) => entry.id === id);
    for (const key of fresh.slice(0, 3)) {
      const [kind, id] = key.split(':');
      if (kind === 'webreturn') notify(`طلب مرتجع من الموقع — ${data.webReturns?.find((entry) => entry.id === id)?.customer ?? 'عميل'}`);
      else if (kind === 'reorder') notify(`${model(id, data.reorder ?? [])?.name ?? 'موديل'} سحبه عالي وهيخلص قريب — اطلبه`);
      else if (kind === 'stale') notify(`${model(id, data.stale)?.name ?? 'موديل'} ماتحركش من ${num(data.thresholds.staleDays)} يوم`);
      else if (kind === 'fast') notify(`${model(id, data.fast)?.name ?? 'موديل'} عليه طلب — اطلبه من المصنع`);
      else if (kind === 'low') notify(`${model(id, data.low)?.name ?? 'موديل'} فاضل منه ${num(model(id, data.low)?.pieces ?? 0)} قطعة`);
      else if (kind === 'back') notify(`${data.customers?.returningToday.find((entry) => entry.id === id)?.name ?? 'عميل قديم'} رجع اشترى تاني`);
    }
  }, [data, keys, notify]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => !box.current?.contains(event.target as Node) && setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    if (!open) {
      // Keep only keys that still exist, so the list never grows without end.
      setSeen(keys);
      try {
        window.localStorage.setItem(SEEN_KEY, JSON.stringify(keys));
      } catch {}
    }
    setOpen(!open);
  };

  const customers = data?.customers;
  const empty = data && (data.webReturns?.length ?? 0) + (data.reorder?.length ?? 0) + data.fast.length + data.low.length + data.stale.length + (customers?.newToday.length ?? 0) + (customers?.returningToday.length ?? 0) + newOrders === 0;

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label={unseen > 0 ? `التنبيهات، ${unseen} جديد` : 'التنبيهات'}
        aria-expanded={open}
        className="relative flex size-9 items-center justify-center rounded-tag border border-line bg-subtle text-body hover:border-line-strong hover:text-ink"
      >
        <Bell className="size-[18px]" aria-hidden />
        {unseen > 0 && (
          <span className="num absolute -end-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-[6px] bg-selvedge px-1 text-[12px] font-bold text-white ring-2 ring-surface" aria-hidden>
            {unseen > 99 ? '99+' : unseen}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="التنبيهات" className="absolute end-0 top-11 z-40 flex max-h-[min(34rem,calc(100dvh-6rem))] w-[23rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-card bg-surface shadow-lift">
          <p className="border-b border-line px-4 py-3 text-[15px] font-semibold text-ink">التنبيهات</p>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!data && <p className="px-4 py-6 text-center text-sm text-muted">بيحمّل…</p>}
            {empty && <p className="px-4 py-8 text-center text-sm text-muted">مفيش تنبيهات دلوقتي</p>}

            {canSell && newOrders > 0 && (
              <Group icon={PackageCheck} tone="bg-camel-soft text-camel" title="طلبات أونلاين جديدة" count={newOrders}>
                <Link href="/orders?tab=new" onClick={() => setOpen(false)} className="text-[13.5px] font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
                  افتح الطلبات الجديدة
                </Link>
              </Group>
            )}

            {canSell && data && (data.webReturns?.length ?? 0) > 0 && (
              <Group icon={Undo2} tone="bg-selvedge-soft text-selvedge" title="طلبات مرتجع من الموقع" count={data.webReturns!.length}>
                <ul>
                  {data.webReturns!.slice(0, 6).map((entry) => (
                    <Row key={entry.id} name={entry.customer} code={`طلب ${entry.order}`}>
                      <span className="num font-semibold text-ink">{num(entry.pieces)}</span> قطعة{entry.reason ? `، ${entry.reason}` : ''}
                    </Row>
                  ))}
                </ul>
                <Link href="/web-returns" onClick={() => setOpen(false)} className="mt-1 inline-block text-[13.5px] font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
                  افتح مرتجعات الموقع
                </Link>
              </Group>
            )}

            {data && (data.reorder?.length ?? 0) > 0 && (
              <Group icon={TrendingUp} tone="bg-denim-soft text-denim-strong" title="سحب عالي — اطلبه قبل ما يخلص" count={data.reorder!.length}>
                <ul>
                  {data.reorder!.slice(0, 8).map((model) => (
                    <Row key={model.id} name={model.name} code={model.modelCode}>
                      اتباع <span className="num font-semibold text-ink">{num(model.sold ?? 0)}</span> في 14 يوم، يكفي <span className="num font-semibold text-ink">{num(model.daysLeft ?? 0)}</span> يوم
                    </Row>
                  ))}
                </ul>
              </Group>
            )}

            {data && data.fast.length > 0 && (
              <Group icon={Flame} tone="bg-selvedge-soft text-selvedge" title="عليه طلب النهارده — اطلبه من المصنع" count={data.fast.length}>
                <ul>
                  {data.fast.map((model) => (
                    <Row key={model.id} name={model.name} code={model.modelCode}>
                      اتباع <span className="num font-semibold text-ink">{num(model.sold ?? 0)}</span>، فاضل <span className="num">{num(model.pieces)}</span>
                    </Row>
                  ))}
                </ul>
              </Group>
            )}

            {data && data.low.length > 0 && (
              <Group icon={PackageMinus} tone="bg-warn-soft text-warn" title={`فاضل ${num(data.thresholds.lowModelPieces)} قطع أو أقل`} count={data.lowCount}>
                <ul>
                  {data.low.slice(0, 8).map((model) => (
                    <Row key={model.id} name={model.name} code={model.modelCode}>
                      فاضل <span className="num font-semibold text-ink">{num(model.pieces)}</span>
                    </Row>
                  ))}
                </ul>
                {canReport && data.lowCount > 8 && (
                  <Link href="/reports?tab=reorder" onClick={() => setOpen(false)} className="mt-1 inline-block text-[13.5px] font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
                    كل الموديلات اللي محتاجة طلب
                  </Link>
                )}
              </Group>
            )}

            {data && data.stale.length > 0 && (
              <Group icon={Snail} tone="bg-subtle text-muted" title={`بضاعة راكدة — من غير بيع من ${num(data.thresholds.staleDays)} يوم`} count={data.staleCount}>
                <ul>
                  {data.stale.slice(0, 8).map((model) => (
                    <Row key={model.id} name={model.name} code={model.modelCode}>
                      <span className="num font-semibold text-ink">{num(model.pieces)}</span> قطعة
                    </Row>
                  ))}
                </ul>
              </Group>
            )}

            {customers && (
              <Group icon={UserPlus} tone="bg-ok-soft text-ok" title="العملاء النهارده" count={customers.newToday.length + customers.returningToday.length}>
                <p className="text-[13.5px] text-body">
                  <span className="num font-semibold text-ink">{num(customers.newToday.length)}</span> عميل جديد النهارده، و<span className="num font-semibold text-ink">{num(customers.newThisMonth)}</span> الشهر ده
                  <span className="text-muted"> (الشهر اللي فات <span className="num">{num(customers.newLastMonth)}</span>)</span>
                </p>
                {customers.returningToday.length > 0 && (
                  <>
                    <p className="mt-2 text-[13px] text-muted">عملاء قدام رجعوا اشتروا</p>
                    <ul>
                      {customers.returningToday.slice(0, 8).map((customer) => (
                        <Row key={customer.id} name={customer.name}>
                          <span className="num">{egp(customer.today)}</span>، الفاتورة رقم <span className="num">{num(customer.invoices)}</span> له
                        </Row>
                      ))}
                    </ul>
                  </>
                )}
                {canReport && (
                  <Link href="/reports?tab=customers" onClick={() => setOpen(false)} className="mt-1 inline-block text-[13.5px] font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
                    تقرير العملاء الجدد
                  </Link>
                )}
              </Group>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
