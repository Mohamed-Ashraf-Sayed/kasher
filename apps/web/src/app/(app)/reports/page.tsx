'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Download, Trash2 } from 'lucide-react';
import { api, download, fetcher } from '@/lib/api';
import { daysAgoIso, egp, formatDate, formatDateTime, num, todayIso } from '@/lib/format';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Panel, cx, useAction } from '@/components/ui';
import { useUser } from '@/components/shell';
import { ChartLegend, SalesChart } from '@/components/charts';
import { useRange } from '@/components/range';
import { Commissions, CustomersReport, Reorder, SalesReport, SupplierAging, Valuation } from './more';

type Tab = 'profit' | 'sales' | 'stock' | 'valuation' | 'reorder' | 'suppliers' | 'commissions' | 'customers' | 'expenses' | 'audit';

const tabs: [Tab, string][] = [
  ['profit', 'الأرباح'],
  ['sales', 'المبيعات'],
  ['stock', 'حركة المخزون'],
  ['valuation', 'تقييم المخزون'],
  ['reorder', 'النواقص'],
  ['suppliers', 'ديون الموردين'],
  ['commissions', 'العمولات'],
  ['customers', 'العملاء الجدد'],
  ['expenses', 'المصروفات'],
  ['audit', 'سجل العمليات'],
];

export default function ReportsPage() {
  const user = useUser();
  const [tab, setTab] = useState<Tab>('profit');
  // The alerts bell links straight to a tab.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (wanted && tabs.some(([value]) => value === wanted)) setTab(wanted);
  }, []);
  if (user.id && !user.capabilities.includes('reports')) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="التقارير للمدير فقط." />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader title="التقارير" description="الأرباح والمصروفات، إيه اللي بيتباع وإيه اللي راكد، ومين عمل إيه." />
      <div className="mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-line-strong bg-surface p-1" role="tablist">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cx(
              'flex h-8 shrink-0 items-center rounded-full px-3.5 text-[13.5px] font-medium whitespace-nowrap transition-colors',
              tab === value ? 'bg-denim text-white' : 'text-body hover:bg-hover',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {user.capabilities.includes('reports') && (
        <>
          {tab === 'profit' && <Profit />}
          {tab === 'sales' && <SalesReport />}
          {tab === 'stock' && <Stock />}
          {tab === 'valuation' && <Valuation />}
          {tab === 'reorder' && <Reorder />}
          {tab === 'suppliers' && <SupplierAging />}
          {tab === 'commissions' && <Commissions />}
          {tab === 'customers' && <CustomersReport />}
          {tab === 'expenses' && <Expenses />}
          {tab === 'audit' && <Audit />}
        </>
      )}
    </div>
  );
}

interface PeriodReport {
  store: { revenue: number; cost: number; invoices: number };
  online: { revenue: number; cost: number; orders: number };
  shipping: { income: number; cost: number };
  expenses: { total: number; byCategory: { category: string; total: number }[] };
  grossProfit: number;
  netProfit: number;
  missingCost: number;
  vat: number;
  writeOffs: { damage: number; gift: number; pieces: number };
  onlineRefunds: number;
  days: { date: string; store: number; online: number }[];
}

function Line({ label, value, hint, sign, strong }: { label: string; value: number; hint?: string; sign?: '+' | '−'; strong?: boolean }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-4 py-2', strong && 'border-t border-line font-display text-lg font-semibold')}>
      <dt>
        {label}
        {hint && <span className="ms-2 text-sm font-normal text-muted">{hint}</span>}
      </dt>
      <dd className={cx('num', strong && value < 0 && 'text-selvedge')}>
        {sign && `${sign} `}
        {egp(value)}
      </dd>
    </div>
  );
}

function Profit() {
  const { from, to, picker } = useRange();
  const { busy, run } = useAction();
  const { data: report } = useSWR<PeriodReport>(`/reports/period?from=${from}&to=${to}`, fetcher, { keepPreviousData: true });
  if (!report) return <>{picker}<Loading /></>;

  return (
    <>
      {picker}
      <div className="grid gap-4 lg:h-[calc(100dvh-21.8rem)] lg:min-h-72 lg:grid-cols-[1fr_1.1fr]">
        <Panel className="p-6 lg:overflow-y-auto">
          <p className="text-sm text-muted">صافي الربح</p>
          <p className={cx('num mt-0.5 text-5xl font-semibold', report.netProfit < 0 && 'text-selvedge')}>{egp(report.netProfit)}</p>
          <dl className="mt-5">
            <Line label="مبيعات المحل" hint={`${num(report.store.invoices)} فاتورة`} value={report.store.revenue} sign="+" />
            <Line label="مبيعات الأونلاين" hint={`${num(report.online.orders)} طلب`} value={report.online.revenue} sign="+" />
            <Line label="تكلفة البضاعة المباعة" value={report.store.cost + report.online.cost} sign="−" />
            <Line label="مجمل الربح" value={report.grossProfit} strong />
            <Line label="شحن محصّل من العملاء" value={report.shipping.income} sign="+" />
            <Line label="تكلفة شركات الشحن" value={report.shipping.cost} sign="−" />
            <Line label="المصروفات" value={report.expenses.total} sign="−" />
            {report.writeOffs.damage + report.writeOffs.gift > 0 && <Line label="تالف وهدايا" hint={`${num(report.writeOffs.pieces)} قطعة بالتكلفة`} value={report.writeOffs.damage + report.writeOffs.gift} sign="−" />}
            <Line label="صافي الربح" value={report.netProfit} strong />
          </dl>
          {(report.vat > 0 || report.onlineRefunds > 0) && (
            <p className="mt-2 text-sm text-muted">
              {report.vat > 0 && <>ضريبة القيمة المضافة جوه مبيعات المحل: <span className="num text-ink">{egp(report.vat)}</span>. </>}
              {report.onlineRefunds > 0 && <>اترد لعملاء الأونلاين: <span className="num text-ink">{egp(report.onlineRefunds)}</span>.</>}
            </p>
          )}
          <Button className="mt-4" busy={busy} onClick={() => run(() => download(`/export/sales.xlsx?from=${from}&to=${to}`, `vero-sales-${from}_${to}.xlsx`))}>
            <Download className="size-4" aria-hidden />
            تصدير مبيعات الفترة Excel
          </Button>
          {report.missingCost > 0 && (
            <p className="mt-3 rounded-tag bg-warn-soft px-3 py-2 text-sm text-warn">
              <span className="num">{num(report.missingCost)}</span> صنف مباع من غير تكلفة مسجّلة، فالربح الحقيقي أقل من الرقم ده. سجّل التكلفة من بيانات الموديل أو فاتورة الشراء.
            </p>
          )}
        </Panel>

        <Panel className="p-6 lg:overflow-y-auto">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-semibold text-ink">المبيعات يوم بيوم</h2>
            <ChartLegend />
          </div>
          <div className="mt-4">
            <SalesChart series={report.days} />
          </div>
          {report.expenses.byCategory.length > 0 && (
            <>
              <h2 className="mt-6 text-sm font-medium text-muted">المصروفات حسب البند</h2>
              <ul className="mt-2 space-y-1.5">
                {report.expenses.byCategory.map((row) => (
                  <li key={row.category} className="flex justify-between">
                    <span>{row.category}</span>
                    <span className="num font-medium">{egp(row.total)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
      </div>
    </>
  );
}

interface StockReport {
  days: number;
  bySize: { name: string; sold: number; stock: number }[];
  byColor: { name: string; sold: number; stock: number }[];
  slow: { name: string; modelCode: string; stock: number; sold: number; value: number }[];
}

function SoldVsStock({ title, rows }: { title: string; rows: StockReport['bySize'] }) {
  const peak = Math.max(...rows.map((row) => Math.max(row.sold, row.stock)), 1);
  return (
    <Panel>
      <h2 className="px-6 pt-5 pb-2 text-[17px] font-semibold text-ink">{title}</h2>
      <ul className="space-y-3 p-5">
        {rows.map((row) => (
          <li key={row.name} className="grid grid-cols-[4.5rem_1fr] items-center gap-3">
            <span className="num truncate font-medium">{row.name}</span>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <div className="h-2 rounded-full bg-denim" style={{ width: `${(row.sold / peak) * 100}%`, minWidth: row.sold > 0 ? 3 : 0 }} />
                <span className="num text-sm">{num(row.sold)}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-2 rounded-full bg-line" style={{ width: `${(row.stock / peak) * 100}%`, minWidth: row.stock > 0 ? 3 : 0 }} />
                <span className="num text-sm text-muted">{num(row.stock)}</span>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Stock() {
  const [days, setDays] = useState(60);
  const { data: report } = useSWR<StockReport>(`/reports/stock?days=${days}`, fetcher, { keepPreviousData: true });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">الفترة:</span>
        {[30, 60, 90].map((value) => (
          <Button key={value} size="sm" variant={days === value ? 'primary' : 'secondary'} onClick={() => setDays(value)}>
            آخر {value} يوم
          </Button>
        ))}
        <span className="ms-auto flex gap-4 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-denim" aria-hidden /> اتباع
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-line" aria-hidden /> في المخزن
          </span>
        </span>
      </div>
      {!report ? (
        <Loading />
      ) : (
        <div className="grid gap-4 lg:h-[calc(100dvh-19.6rem)] lg:min-h-72 lg:grid-cols-3 lg:[&>section]:overflow-y-auto">
          <SoldVsStock title="المقاسات" rows={report.bySize} />
          <SoldVsStock title="الألوان" rows={report.byColor} />
          <Panel>
            <h2 className="px-6 pt-5 pb-2 text-[17px] font-semibold text-ink">الموديلات الراكدة</h2>
            <p className="px-5 pt-3 text-sm text-muted">أقل الموديلات مبيعًا بالنسبة للي في المخزن — مرشّحة لعرض أو تخفيض.</p>
            <ul className="divide-y divide-line">
              {report.slow.map((model) => (
                <li key={model.modelCode} className="flex items-center gap-4 px-6 py-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{model.name}</p>
                    <p className="num text-sm text-muted">{model.modelCode}</p>
                  </div>
                  <span className="text-sm text-muted">
                    اتباع <span className="num font-medium text-ink">{num(model.sold)}</span> من <span className="num">{num(model.sold + model.stock)}</span>
                  </span>
                  <span className="w-28 text-end">
                    <span className="num font-semibold">{egp(model.value)}</span>
                    <span className="block text-xs text-muted">قيمة الراكد</span>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}
    </>
  );
}

interface Expense {
  id: string;
  category: string;
  amount: string;
  note: string | null;
  spentAt: string;
}

const categories = ['إيجار', 'مرتبات', 'كهرباء ومياه', 'تسويق وإعلانات', 'صيانة', 'أخرى'];

function Expenses() {
  const { from, to, picker } = useRange();
  const { busy, run } = useAction();
  const { data: expenses, mutate } = useSWR<Expense[]>(`/expenses?from=${from}&to=${to}`, fetcher, { keepPreviousData: true });
  const [form, setForm] = useState({ category: categories[0], amount: '', note: '', spentAt: todayIso() });

  async function add() {
    const saved = await run(
      () => api('/expenses', { body: { category: form.category, amount: Number(form.amount), note: form.note || undefined, spentAt: form.spentAt } }),
      'اتسجّل المصروف',
    );
    if (saved) {
      setForm({ ...form, amount: '', note: '' });
      mutate();
    }
  }

  return (
    <>
      <Panel className="mb-4 p-5">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_8rem_10rem_1.4fr_auto]">
          <Field label="البند">
            <Input list="expense-categories" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} />
            <datalist id="expense-categories">{categories.map((category) => <option key={category} value={category} />)}</datalist>
          </Field>
          <Field label="المبلغ">
            <Input type="number" min={0} dir="ltr" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
          </Field>
          <Field label="التاريخ">
            <Input type="date" dir="ltr" max={todayIso()} value={form.spentAt} onChange={(event) => setForm({ ...form, spentAt: event.target.value })} />
          </Field>
          <Field label="ملاحظة">
            <Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
          </Field>
          <Button variant="primary" busy={busy} disabled={!(Number(form.amount) > 0) || form.category.trim().length < 2} onClick={add}>
            سجّل المصروف
          </Button>
        </div>
      </Panel>
      {picker}
      <Panel>
        {!expenses ? (
          <Loading />
        ) : expenses.length === 0 ? (
          <Empty title="مفيش مصروفات في الفترة دي" hint="سجّل الإيجار والمرتبات والفواتير عشان صافي الربح يطلع صح." />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {expenses.map((expense) => (
                <li key={expense.id} className="flex items-center gap-4 px-6 py-3.5">
                  <span className="w-32 truncate font-medium">{expense.category}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-muted">{expense.note}</span>
                  <span className="num text-sm text-muted">{formatDate(expense.spentAt)}</span>
                  <span className="num w-24 text-end font-semibold">{egp(expense.amount)}</span>
                  <button
                    type="button"
                    aria-label={`احذف مصروف ${expense.category}`}
                    className="p-1.5 text-muted hover:text-selvedge"
                    onClick={async () => window.confirm(`تحذف مصروف ${expense.category} بقيمة ${Number(expense.amount)}؟`) && (await run(() => api(`/expenses/${expense.id}`, { method: 'DELETE' }).then(() => true), 'اتحذف المصروف')) && mutate()}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="flex justify-between border-t border-line px-5 py-3 font-display font-semibold">
              <span>الإجمالي</span>
              <span className="num">{egp(expenses.reduce((total, expense) => total + Number(expense.amount), 0))}</span>
            </p>
          </>
        )}
      </Panel>
    </>
  );
}

interface AuditEntry {
  id: string;
  userName: string;
  summary: string;
  createdAt: string;
}

function Audit() {
  const { data: entries } = useSWR<AuditEntry[]>('/audit', fetcher);
  if (!entries) return <Loading />;
  return (
    <Panel>
      {entries.length === 0 ? (
        <Empty title="السجل فاضي" hint="الخصومات، المرتجعات، تغيير الأسعار، الجرد، وتقفيل الورديات بتتسجّل هنا." />
      ) : (
        <ul className="divide-y divide-line">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-6 py-3.5">
              <span className="w-20 shrink-0 truncate font-medium">{entry.userName}</span>
              <span className="min-w-0 flex-1">{entry.summary}</span>
              <span className="num text-sm text-muted">{formatDateTime(entry.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
