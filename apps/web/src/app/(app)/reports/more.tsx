'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/lib/api';
import { egp, formatDate, num, paymentLabels } from '@/lib/format';
import { roleLabels, type PaymentMethod, type Role } from '@/lib/types';
import { Badge, Empty, Loading, Panel, Tabs, cx, table } from '@/components/ui';
import { CapsuleBars, Donut, hourLabel, seriesColor } from '@/components/charts';
import { useRange } from '@/components/range';

/** A headline number above a report. */
function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'ok' | 'alert' }) {
  return (
    <div className="rounded-card bg-surface p-5 shadow-xs">
      <p className="text-[13.5px] text-muted">{label}</p>
      <p className={cx('num mt-1 text-[26px] leading-8 font-semibold', tone === 'ok' ? 'text-ok' : tone === 'alert' ? 'text-selvedge' : 'text-ink')}>{value}</p>
      {hint && <p className="mt-1 text-[13px] text-muted">{hint}</p>}
    </div>
  );
}

/** A table that scrolls inside its panel so the page itself does not. */
function Scroll({ children, className, room = 'max-h-[calc(100dvh-32.5rem)]' }: { children: React.ReactNode; className?: string; room?: string }) {
  return <div className={cx('min-h-44 overflow-auto', room, className)}>{children}</div>;
}

interface Bucket {
  name: string;
  pieces: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
}

interface SalesData {
  invoices: number;
  pieces: number;
  revenue: number;
  profit: number;
  models: (Bucket & { modelCode: string })[];
  categories: Bucket[];
  brands: Bucket[];
  sellers: (Bucket & { invoices: number })[];
  hours: { hour: number; invoices: number; revenue: number }[];
  methods: { method: PaymentMethod; total: number; count: number }[];
}

/** Rows as coloured bars against the biggest one, with the money beside each. */
function ShareBars({ rows }: { rows: Bucket[] }) {
  const top = Math.max(1, ...rows.map((row) => row.revenue));
  return (
    <ul className="space-y-3">
      {rows.slice(0, 8).map((row, index) => (
        <li key={row.name}>
          <div className="flex items-baseline justify-between gap-3 text-[14px]">
            <span className="truncate text-ink">{row.name}</span>
            <span className="num shrink-0 font-medium text-ink">{egp(row.revenue)}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-3">
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-hover">
              <div className="h-full rounded-full" style={{ width: `${Math.max(3, (row.revenue / top) * 100)}%`, background: seriesColor(index) }} />
            </div>
            <span className="num w-28 shrink-0 text-end text-[13px] text-muted">
              {num(row.pieces)} قطعة، ربح {row.margin}%
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function SalesReport() {
  const { from, to, picker } = useRange();
  const [view, setView] = useState<'models' | 'groups' | 'sellers'>('models');
  const { data } = useSWR<SalesData>(`/reports/sales?from=${from}&to=${to}`, fetcher, { keepPreviousData: true });
  if (!data) return <>{picker}<Loading /></>;
  const busiest = Math.max(1, ...data.hours.map((hour) => hour.revenue));
  const open = data.hours.filter((hour) => hour.invoices > 0);
  const firstHour = open.length ? Math.max(0, open[0].hour - 1) : 9;
  const lastHour = open.length ? Math.min(23, open[open.length - 1].hour + 1) : 22;

  return (
    <>
      {picker}
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Figure label="مبيعات المحل (بعد المرتجع)" value={egp(data.revenue)} hint={`${num(data.invoices)} فاتورة`} />
        <Figure label="قطع اتباعت" value={num(data.pieces)} hint={data.invoices ? `${(data.pieces / data.invoices).toFixed(1)} قطعة في الفاتورة` : undefined} />
        <Figure label="مجمل الربح" value={egp(data.profit)} tone={data.profit < 0 ? 'alert' : 'ok'} hint={data.revenue ? `${Math.round((data.profit / data.revenue) * 100)}% من المبيعات` : undefined} />
        <Figure label="متوسط الفاتورة" value={egp(data.invoices ? Math.round(data.revenue / data.invoices) : 0)} />
      </div>

      <div className="grid gap-4 xl:h-[calc(100dvh-30.4rem)] xl:min-h-64 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:[&>*]:min-h-0 xl:[&>*]:overflow-y-auto">
        <Panel className="p-4">
          <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-subtle p-2.5">
            <h2 className="me-auto ps-2 text-[17px] font-semibold text-ink">إيه اللي بيتباع</h2>
            <Tabs
              label="طريقة العرض"
              value={view}
              onChange={setView}
              items={[
                { value: 'models', label: 'الموديلات' },
                { value: 'groups', label: 'الأقسام والماركات' },
                { value: 'sellers', label: 'البائعين' },
              ]}
            />
          </div>
          {view === 'models' &&
            (data.models.length === 0 ? (
              <Empty title="مفيش مبيعات في الفترة دي" />
            ) : (
              <Scroll className="mt-3" room="max-h-[calc(100dvh-39rem)]">
                <table className={cx(table.table, 'min-w-[560px]')}>
                  <thead className="sticky top-0 z-10">
                    <tr className={table.headRow}>
                      <th scope="col" className={table.th}>الموديل</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>القطع</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>المبيعات</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>الربح</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>الهامش</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.models.map((row) => (
                      <tr key={row.modelCode}>
                        <td className={table.td}>
                          <span className="block font-medium text-ink">{row.name}</span>
                          <span dir="ltr" className="num text-[13px] text-muted">{row.modelCode}</span>
                        </td>
                        <td className={cx(table.td, 'num text-end')}>{num(row.pieces)}</td>
                        <td className={cx(table.td, 'num text-end font-medium text-ink')}>{num(row.revenue)}</td>
                        <td className={cx(table.td, 'num text-end', row.profit < 0 ? 'text-selvedge' : 'text-ok')}>{num(row.profit)}</td>
                        <td className={cx(table.td, 'text-end')}>
                          <Badge tone={row.margin >= 30 ? 'ok' : row.margin >= 10 ? 'warn' : 'alert'}>
                            <span className="num">{row.margin}%</span>
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ))}
          {view === 'groups' && (
            <Scroll className="mt-3 grid gap-8 px-3 pt-2 sm:grid-cols-2" room="max-h-[calc(100dvh-39rem)]">
              <div>
                <h3 className="mb-3 text-[14px] font-medium text-muted">الأقسام</h3>
                {data.categories.length ? <ShareBars rows={data.categories} /> : <p className="text-muted">مفيش مبيعات.</p>}
              </div>
              <div>
                <h3 className="mb-3 text-[14px] font-medium text-muted">الماركات</h3>
                {data.brands.length ? <ShareBars rows={data.brands} /> : <p className="text-muted">مفيش مبيعات.</p>}
              </div>
            </Scroll>
          )}
          {view === 'sellers' &&
            (data.sellers.length === 0 ? (
              <Empty title="مفيش مبيعات في الفترة دي" />
            ) : (
              <Scroll className="mt-3" room="max-h-[calc(100dvh-39rem)]">
                <table className={table.table}>
                  <thead className="sticky top-0 z-10">
                    <tr className={table.headRow}>
                      <th scope="col" className={table.th}>البائع</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>الفواتير</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>القطع</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>المبيعات</th>
                      <th scope="col" className={cx(table.th, 'text-end')}>الربح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sellers.map((row) => (
                      <tr key={row.name}>
                        <td className={cx(table.td, 'font-medium text-ink')}>{row.name}</td>
                        <td className={cx(table.td, 'num text-end')}>{num(row.invoices)}</td>
                        <td className={cx(table.td, 'num text-end')}>{num(row.pieces)}</td>
                        <td className={cx(table.td, 'num text-end font-medium text-ink')}>{num(row.revenue)}</td>
                        <td className={cx(table.td, 'num text-end text-ok')}>{num(row.profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ))}
        </Panel>

        <div className="space-y-4">
          <Panel className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">طرق الدفع</h2>
            {data.methods.length === 0 ? (
              <p className="mt-3 text-muted">مفيش مبيعات في الفترة دي.</p>
            ) : (
              <div className="mt-3 flex items-center gap-5">
                <Donut values={data.methods.map((row) => row.total)} label="إجمالي" total={num(Math.round(data.methods.reduce((sum, row) => sum + row.total, 0)))} />
                <ul className="min-w-0 flex-1 space-y-2">
                  {data.methods.map((row, index) => (
                    <li key={row.method} className="flex items-center gap-2 text-[14px]">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColor(index) }} aria-hidden />
                      <span className="flex-1 truncate text-body">{paymentLabels[row.method]}</span>
                      <span className="num font-medium text-ink">{egp(row.total)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
          <Panel className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">أكتر ساعات فيها بيع</h2>
            <div className="mt-3 flex h-24 items-end gap-1.5" role="img" aria-label="المبيعات حسب ساعة اليوم">
              {data.hours.slice(firstHour, lastHour + 1).map((hour) => (
                <div key={hour.hour} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${hourLabel(hour.hour)}: ${egp(hour.revenue)} في ${num(hour.invoices)} فاتورة`}>
                  <div
                    className="w-full rounded-t-[6px]"
                    style={{ height: `${Math.max(hour.revenue > 0 ? 6 : 2, (hour.revenue / busiest) * 100)}%`, background: hour.revenue === busiest && busiest > 1 ? seriesColor(2) : hour.revenue > 0 ? seriesColor(0) : 'var(--color-line-strong)' }}
                  />
                  <span className="num text-[12px] text-muted">{hourLabel(hour.hour)}</span>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

interface ValuationData {
  pieces: number;
  cost: number;
  retail: number;
  missingCost: number;
  byCategory: Group[];
  byBrand: Group[];
  bySeason: Group[];
  models: { id: string; name: string; modelCode: string; category: string | null; brand: string | null; season: string | null; pieces: number; cost: number; retail: number }[];
}
interface Group {
  name: string;
  pieces: number;
  cost: number;
  retail: number;
}

export function Valuation() {
  const { data } = useSWR<ValuationData>('/reports/valuation', fetcher);
  const [by, setBy] = useState<'byCategory' | 'byBrand' | 'bySeason'>('byCategory');
  if (!data) return <Loading />;
  const groups = data[by];
  const top = Math.max(1, ...groups.map((group) => group.retail));
  return (
    <>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Figure label="قطع على الرف" value={num(data.pieces)} />
        <Figure label="قيمة المخزون بالتكلفة" value={egp(data.cost)} hint="اللي دفعته فيه" />
        <Figure label="قيمته بسعر البيع" value={egp(data.retail)} hint="لو اتباع كله بسعره" />
        <Figure label="الربح المتوقع" value={egp(data.retail - data.cost)} tone="ok" hint={data.retail ? `${Math.round(((data.retail - data.cost) / data.retail) * 100)}% هامش` : undefined} />
      </div>
      {data.missingCost > 0 && (
        <p className="mb-4 rounded-tag bg-warn-soft px-3 py-2 text-sm text-warn">
          <span className="num">{num(data.missingCost)}</span> موديل من غير تكلفة مسجّلة، فقيمة المخزون بالتكلفة أقل من الحقيقي.
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <Panel className="p-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="me-auto text-[15px] font-semibold text-ink">المخزون متوزّع إزاي</h2>
            <Tabs
              label="التقسيم"
              value={by}
              onChange={setBy}
              items={[
                { value: 'byCategory', label: 'القسم' },
                { value: 'byBrand', label: 'الماركة' },
                { value: 'bySeason', label: 'الموسم' },
              ]}
            />
          </div>
          <ul className="mt-4 max-h-[calc(100dvh-35rem)] min-h-40 space-y-3.5 overflow-auto pe-1">
            {groups.map((group, index) => (
              <li key={group.name}>
                <div className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="truncate text-ink">{group.name}</span>
                  <span className="num shrink-0 font-medium text-ink">{egp(group.retail)}</span>
                </div>
                <div className="mt-1.5 flex items-center gap-3">
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-hover">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(3, (group.retail / top) * 100)}%`, background: seriesColor(index) }} />
                  </div>
                  <span className="num w-32 shrink-0 text-end text-[13px] text-muted">
                    {num(group.pieces)} قطعة، تكلفة {num(group.cost)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel className="p-4">
          <h2 className="rounded-[10px] bg-subtle px-4 py-3 text-[17px] font-semibold text-ink">أكبر الموديلات قيمة</h2>
          <Scroll className="mt-3">
            <table className={cx(table.table, 'min-w-[520px]')}>
              <thead className="sticky top-0 z-10">
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>الموديل</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>القطع</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>بالتكلفة</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>بسعر البيع</th>
                </tr>
              </thead>
              <tbody>
                {data.models.map((row) => (
                  <tr key={row.id}>
                    <td className={table.td}>
                      <span className="block font-medium text-ink">{row.name}</span>
                      <span className="text-[13px] text-muted">
                        <bdo dir="ltr" className="num">{row.modelCode}</bdo>
                        {row.brand && `، ${row.brand}`}
                        {row.season && `، ${row.season}`}
                      </span>
                    </td>
                    <td className={cx(table.td, 'num text-end')}>{num(row.pieces)}</td>
                    <td className={cx(table.td, 'num text-end')}>{num(row.cost)}</td>
                    <td className={cx(table.td, 'num text-end font-medium text-ink')}>{num(row.retail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        </Panel>
      </div>
    </>
  );
}

interface ReorderRow {
  id: string;
  name: string;
  modelCode: string;
  brand: string | null;
  level: number;
  short: number;
  image: string | null;
  supplier: { id: string; name: string } | null;
  lastCost: number | null;
  lastBought: string | null;
  variants: { id: string; color: string; size: string; quantity: number }[];
}

export function Reorder() {
  const { data } = useSWR<ReorderRow[]>('/reports/reorder', fetcher);
  if (!data) return <Loading />;
  const out = data.reduce((sum, row) => sum + row.variants.filter((variant) => variant.quantity <= 0).length, 0);
  return (
    <>
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Figure label="موديلات محتاجة طلب" value={num(data.length)} tone={data.length ? 'alert' : undefined} />
        <Figure label="مقاسات خلصت خالص" value={num(out)} hint="كميتها صفر" />
        <Figure label="قطع ناقصة عن الحد" value={num(data.reduce((sum, row) => sum + row.short, 0))} hint="أقل كمية ترجّع كل مقاس فوق حده" />
      </div>
      <Panel className="p-4">
        <h2 className="rounded-[10px] bg-subtle px-4 py-3 text-[17px] font-semibold text-ink">قائمة إعادة الطلب</h2>
        {data.length === 0 ? (
          <Empty title="مفيش نواقص" hint="كل المقاسات فوق حد إعادة الطلب." />
        ) : (
          <Scroll className="mt-3">
            <table className={cx(table.table, 'min-w-[720px]')}>
              <thead className="sticky top-0 z-10">
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>الموديل</th>
                  <th scope="col" className={table.th}>المقاسات الناقصة</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>الحد</th>
                  <th scope="col" className={table.th}>آخر مورد</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => (
                  <tr key={row.id}>
                    <td className={table.td}>
                      <span className="block font-medium text-ink">{row.name}</span>
                      <span dir="ltr" className="num text-[13px] text-muted">{row.modelCode}</span>
                    </td>
                    <td className={table.td}>
                      <div className="flex flex-wrap gap-1.5">
                        {row.variants.map((variant) => (
                          <Badge key={variant.id} tone={variant.quantity <= 0 ? 'alert' : 'warn'}>
                            {variant.color} / <bdo dir="ltr">{variant.size}</bdo>: <span className="num">{variant.quantity}</span>
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className={cx(table.td, 'num text-end')}>{row.level}</td>
                    <td className={table.td}>
                      {row.supplier ? (
                        <>
                          <span className="block text-ink">{row.supplier.name}</span>
                          <span className="num text-[13px] text-muted">
                            {row.lastBought && formatDate(row.lastBought)}
                            {row.lastCost !== null && `، التكلفة ${num(row.lastCost)}`}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted">مفيش فاتورة شراء</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        )}
      </Panel>
    </>
  );
}

interface AgingData {
  rows: { id: string; name: string; phone: string | null; balance: number; d30: number; d60: number; d90: number; older: number }[];
  totals: { balance: number; d30: number; d60: number; d90: number; older: number };
}

const ages = [
  ['d30', 'لحد 30 يوم'],
  ['d60', '31 – 60 يوم'],
  ['d90', '61 – 90 يوم'],
  ['older', 'أكتر من 90 يوم'],
] as const;

export function SupplierAging() {
  const { data } = useSWR<AgingData>('/reports/supplier-aging', fetcher);
  if (!data) return <Loading />;
  const total = Math.max(1, data.totals.balance);
  return (
    <>
      <Panel className="mb-4 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-ink">اللي عليك للموردين حسب عمره</h2>
          <p className="num text-[26px] font-semibold text-ink">{egp(data.totals.balance)}</p>
        </div>
        <div className="mt-4 flex h-4 overflow-hidden rounded-full bg-hover" role="img" aria-label="توزيع الديون حسب العمر">
          {ages.map(([key], index) => (data.totals[key] > 0 ? <div key={key} style={{ width: `${(data.totals[key] / total) * 100}%`, background: seriesColor(index) }} /> : null))}
        </div>
        <ul className="mt-4 grid gap-3 sm:grid-cols-4">
          {ages.map(([key, label], index) => (
            <li key={key}>
              <p className="flex items-center gap-2 text-[13.5px] text-muted">
                <span className="size-2.5 rounded-full" style={{ background: seriesColor(index) }} aria-hidden />
                {label}
              </p>
              <p className="num mt-0.5 text-[18px] font-semibold text-ink">{egp(data.totals[key])}</p>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel className="p-4">
        {data.rows.length === 0 ? (
          <Empty title="مفيش ديون للموردين" hint="كل فواتير الشراء مدفوعة." />
        ) : (
          <Scroll room="max-h-[calc(100dvh-36rem)]">
            <table className={cx(table.table, 'min-w-[680px]')}>
              <thead className="sticky top-0 z-10">
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>المورد</th>
                  {ages.map(([key, label]) => (
                    <th key={key} scope="col" className={cx(table.th, 'text-end')}>{label}</th>
                  ))}
                  <th scope="col" className={cx(table.th, 'text-end')}>الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.id}>
                    <td className={table.td}>
                      <span className="block font-medium text-ink">{row.name}</span>
                      {row.phone && <span dir="ltr" className="num text-[13px] text-muted">{row.phone}</span>}
                    </td>
                    {ages.map(([key]) => (
                      <td key={key} className={cx(table.td, 'num text-end', key === 'older' && row.older > 0 && 'font-medium text-selvedge')}>{row[key] ? num(row[key]) : '—'}</td>
                    ))}
                    <td className={cx(table.td, 'num text-end font-semibold', row.balance < 0 ? 'text-ok' : 'text-ink')}>{num(row.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        )}
      </Panel>
    </>
  );
}

interface CommissionData {
  rows: { id: string; name: string; role: Role; invoices: number; gross: number; returned: number; net: number; percent: number; commission: number }[];
  totals: { net: number; commission: number };
}

export function Commissions() {
  const { from, to, picker } = useRange();
  const { data } = useSWR<CommissionData>(`/reports/commissions?from=${from}&to=${to}`, fetcher, { keepPreviousData: true });
  if (!data) return <>{picker}<Loading /></>;
  return (
    <>
      {picker}
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <Figure label="صافي مبيعات البائعين" value={egp(data.totals.net)} hint="بعد خصم المرتجعات" />
        <Figure label="إجمالي العمولات المستحقة" value={egp(data.totals.commission)} tone="ok" />
      </div>
      <Panel className="p-4">
        {data.rows.length === 0 ? (
          <Empty title="مفيش مبيعات في الفترة دي" hint="نسبة عمولة كل موظف بتتحدد من الإعدادات، حسابات الموظفين." />
        ) : (
          <Scroll room="max-h-[calc(100dvh-34rem)]">
            <table className={cx(table.table, 'min-w-[680px]')}>
              <thead className="sticky top-0 z-10">
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>البائع</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>الفواتير</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>المبيعات</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>المرتجع</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>الصافي</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>النسبة</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>العمولة</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.id}>
                    <td className={table.td}>
                      <span className="block font-medium text-ink">{row.name}</span>
                      <span className="text-[13px] text-muted">{roleLabels[row.role]}</span>
                    </td>
                    <td className={cx(table.td, 'num text-end')}>{num(row.invoices)}</td>
                    <td className={cx(table.td, 'num text-end')}>{num(row.gross)}</td>
                    <td className={cx(table.td, 'num text-end text-muted')}>{row.returned ? num(row.returned) : '—'}</td>
                    <td className={cx(table.td, 'num text-end font-medium text-ink')}>{num(row.net)}</td>
                    <td className={cx(table.td, 'num text-end')}>{row.percent}%</td>
                    <td className={cx(table.td, 'num text-end font-semibold text-ok')}>{egp(row.commission)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        )}
      </Panel>
    </>
  );
}

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  createdAt: string;
  invoices: number;
  spent: number;
}

interface CustomersData {
  month: string;
  months: { month: string; count: number }[];
  added: CustomerRow[];
  returning: CustomerRow[];
}

/** New customers month by month, and who came back to buy again in the chosen month. */
export function CustomersReport() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('en-CA').slice(0, 7));
  const [view, setView] = useState<'added' | 'returning'>('added');
  const { data } = useSWR<CustomersData>(`/reports/customers?month=${month}`, fetcher, { keepPreviousData: true });
  const picker = (
    <label className="mb-4 flex w-fit items-center gap-3 rounded-[10px] bg-surface px-4 py-2.5 text-sm text-body shadow-xs">
      الشهر
      <input
        type="month"
        dir="ltr"
        value={month}
        max={new Date().toLocaleDateString('en-CA').slice(0, 7)}
        onChange={(event) => event.target.value && setMonth(event.target.value)}
        className="num h-9 rounded-[10px] bg-subtle px-3 text-ink"
      />
    </label>
  );
  if (!data) return <>{picker}<Loading /></>;
  const rows = data[view];
  const before = data.months[10]?.count ?? 0;
  const change = data.added.length - before;
  return (
    <>
      {picker}
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Figure
          label="عملاء جدد في الشهر"
          value={num(data.added.length)}
          tone="ok"
          hint={change === 0 ? 'زي الشهر اللي قبله' : `${change > 0 ? 'أكتر' : 'أقل'} من الشهر اللي قبله بـ ${num(Math.abs(change))}`}
        />
        <Figure label="عملاء قدام رجعوا اشتروا" value={num(data.returning.length)} />
        <Figure label="مشتريات العملاء الجدد" value={egp(data.added.reduce((sum, row) => sum + row.spent, 0))} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Panel className="p-4">
          <h2 className="mb-2 text-[15px] font-semibold text-ink">العملاء الجدد في آخر 12 شهر</h2>
          <CapsuleBars points={data.months.map((entry) => ({ label: String(new Date(entry.month).getMonth() + 1), value: entry.count }))} highlight={11} format={(value) => `${num(value)} عميل`} />
        </Panel>
        <Panel className="p-4">
          <div className="mb-3">
            <Tabs
              label="العملاء"
              value={view}
              onChange={setView}
              items={[
                { value: 'added', label: 'الجدد', count: data.added.length },
                { value: 'returning', label: 'رجعوا اشتروا', count: data.returning.length },
              ]}
            />
          </div>
          {rows.length === 0 ? (
            <Empty title={view === 'added' ? 'مفيش عملاء جدد في الشهر ده' : 'مفيش عملاء قدام اشتروا في الشهر ده'} hint="العميل بيتسجل لما رقمه يتكتب على الفاتورة." />
          ) : (
            <Scroll room="max-h-[calc(100dvh-37rem)]">
              <table className={cx(table.table, 'min-w-[520px]')}>
                <thead className="sticky top-0 z-10">
                  <tr className={table.headRow}>
                    <th scope="col" className={table.th}>العميل</th>
                    <th scope="col" className={table.th}>الموبايل</th>
                    <th scope="col" className={table.th}>{view === 'added' ? 'اتسجّل' : 'عميل من'}</th>
                    <th scope="col" className={cx(table.th, 'text-end')}>الفواتير</th>
                    <th scope="col" className={cx(table.th, 'text-end')}>{view === 'added' ? 'اشترى بـ' : 'اشترى في الشهر بـ'}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className={cx(table.td, 'font-medium text-ink')}>{row.name}</td>
                      <td className={cx(table.td, 'num')} dir="ltr">{row.phone}</td>
                      <td className={cx(table.td, 'num text-muted')}>{formatDate(row.createdAt)}</td>
                      <td className={cx(table.td, 'num text-end')}>{num(row.invoices)}</td>
                      <td className={cx(table.td, 'num text-end font-medium text-ink')}>{egp(row.spent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          )}
        </Panel>
      </div>
    </>
  );
}
