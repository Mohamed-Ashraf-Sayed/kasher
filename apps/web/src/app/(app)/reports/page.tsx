'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Download, Trash2 } from 'lucide-react';
import { api, download, fetcher } from '@/lib/api';
import { daysAgoIso, egp, formatDate, formatDateTime, num, todayIso } from '@/lib/format';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Panel, cx, useAction } from '@/components/ui';
import { useUser } from '@/components/shell';

type Tab = 'profit' | 'stock' | 'expenses' | 'audit';

const tabs: [Tab, string][] = [
  ['profit', 'الأرباح'],
  ['stock', 'حركة المخزون'],
  ['expenses', 'المصروفات'],
  ['audit', 'سجل العمليات'],
];

export default function ReportsPage() {
  const user = useUser();
  const [tab, setTab] = useState<Tab>('profit');
  if (user.id && !user.capabilities.includes('reports')) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="التقارير للمدير فقط." />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-8">
      <PageHeader title="التقارير" description="الأرباح والمصروفات، إيه اللي بيتباع وإيه اللي راكد، ومين عمل إيه." />
      <div className="mb-5 flex gap-1 overflow-x-auto" role="tablist">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cx(
              'shrink-0 rounded-tag px-3.5 py-2 font-medium whitespace-nowrap transition-colors',
              tab === value ? 'bg-denim-deep text-white' : 'text-muted hover:bg-surface hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {user.capabilities.includes('reports') && (
        <>
          {tab === 'profit' && <Profit />}
          {tab === 'stock' && <Stock />}
          {tab === 'expenses' && <Expenses />}
          {tab === 'audit' && <Audit />}
        </>
      )}
    </div>
  );
}

const startOfMonth = () => `${todayIso().slice(0, 8)}01`;

function useRange() {
  const [from, setFrom] = useState(startOfMonth);
  const [to, setTo] = useState(todayIso);
  const presets: [string, () => void][] = [
    ['الشهر ده', () => (setFrom(startOfMonth()), setTo(todayIso()))],
    ['آخر 7 أيام', () => (setFrom(daysAgoIso(6)), setTo(todayIso()))],
    ['آخر 30 يوم', () => (setFrom(daysAgoIso(29)), setTo(todayIso()))],
  ];
  const picker = (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-40">
        <Field label="من">
          <Input type="date" dir="ltr" max={to} value={from} onChange={(event) => event.target.value && setFrom(event.target.value)} />
        </Field>
      </div>
      <div className="w-40">
        <Field label="إلى">
          <Input type="date" dir="ltr" min={from} max={todayIso()} value={to} onChange={(event) => event.target.value && setTo(event.target.value)} />
        </Field>
      </div>
      <div className="flex gap-1">
        {presets.map(([label, apply]) => (
          <Button key={label} size="sm" variant="quiet" onClick={apply}>
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
  return { from, to, picker };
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
  const peak = Math.max(...report.days.map((day) => day.store + day.online), 1);

  return (
    <>
      {picker}
      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <Panel className="p-6">
          <p className="text-sm text-muted">صافي الربح</p>
          <p className={cx('num mt-0.5 text-5xl font-semibold tracking-tight', report.netProfit < 0 && 'text-selvedge')}>{egp(report.netProfit)}</p>
          <dl className="mt-5">
            <Line label="مبيعات المحل" hint={`${num(report.store.invoices)} فاتورة`} value={report.store.revenue} sign="+" />
            <Line label="مبيعات الأونلاين" hint={`${num(report.online.orders)} طلب`} value={report.online.revenue} sign="+" />
            <Line label="تكلفة البضاعة المباعة" value={report.store.cost + report.online.cost} sign="−" />
            <Line label="مجمل الربح" value={report.grossProfit} strong />
            <Line label="شحن محصّل من العملاء" value={report.shipping.income} sign="+" />
            <Line label="تكلفة شركات الشحن" value={report.shipping.cost} sign="−" />
            <Line label="المصروفات" value={report.expenses.total} sign="−" />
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

        <Panel className="p-6">
          <h2 className="text-sm font-medium text-muted">المبيعات يوم بيوم</h2>
          <div className="mt-2 flex gap-4 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-denim" aria-hidden /> المحل
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-[#8f9cc9]" aria-hidden /> الأونلاين
            </span>
          </div>
          <ol className="mt-4 flex h-52 items-end gap-px" aria-label="المبيعات اليومية">
            {report.days.map((day) => (
              <li key={day.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${formatDate(day.date)} — ${egp(day.store + day.online)}`}>
                <span className="w-full rounded-t-sm bg-[#8f9cc9]" style={{ height: `${(day.online / peak) * 100}%` }} />
                <span className={cx('w-full bg-denim', day.online === 0 && 'rounded-t-sm')} style={{ height: `${(day.store / peak) * 100}%`, minHeight: day.store + day.online > 0 ? 2 : 0 }} />
              </li>
            ))}
          </ol>
          <div className="num mt-1.5 flex justify-between text-xs text-muted">
            <span>{formatDate(report.days[0].date)}</span>
            <span>{formatDate(report.days[report.days.length - 1].date)}</span>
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
      <h2 className="border-b border-line px-5 py-3.5 font-semibold">{title}</h2>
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
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <SoldVsStock title="المقاسات" rows={report.bySize} />
            <SoldVsStock title="الألوان" rows={report.byColor} />
          </div>
          <Panel className="mt-4">
            <h2 className="border-b border-line px-5 py-3.5 font-semibold">الموديلات الراكدة</h2>
            <p className="px-5 pt-3 text-sm text-muted">أقل الموديلات مبيعًا بالنسبة للي في المخزن — مرشّحة لعرض أو تخفيض.</p>
            <ul className="divide-y divide-line">
              {report.slow.map((model) => (
                <li key={model.modelCode} className="flex items-center gap-4 px-5 py-3">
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
        </>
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
                <li key={expense.id} className="flex items-center gap-4 px-5 py-3">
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
            <li key={entry.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-5 py-3">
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
