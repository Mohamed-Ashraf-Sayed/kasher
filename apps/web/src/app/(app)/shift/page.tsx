'use client';

import { openDrawerForCashIn } from '@/lib/printer';
import { useState } from 'react';
import useSWR from 'swr';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels } from '@/lib/format';
import type { PaymentMethod } from '@/lib/types';
import { Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, cx, useAction } from '@/components/ui';
import { useUser } from '@/components/shell';
import { useAccounts } from '@/components/accounts';
import { Select } from '@/components/ui';
import { CashDifference, OpenShiftForm, ShiftReportModal, shiftNumber, type ShiftSummary } from '@/components/shift';

type Tab = 'current' | 'history' | 'report';

export default function ShiftPage() {
  const isAdmin = useUser().capabilities.includes('reports');
  const [tab, setTab] = useState<Tab>('current');
  const tabs: [Tab, string][] = [
    ['current', 'الوردية الحالية'],
    ['history', 'ورديات اتقفلت'],
    ...(isAdmin ? ([['report', 'تقرير اليوم']] as [Tab, string][]) : []),
  ];

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader title="الوردية والتقارير" description="افتح الوردية برصيد الدرج، واقفلها بعدّ الفلوس آخر اليوم." />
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
      {tab === 'current' && (
<CurrentShift />
      )}
      {tab === 'history' && <History showCashier={isAdmin} />}
      {tab === 'report' && <DailyReport />}
    </div>
  );
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'alert' }) {
  return (
    <div>
      <p className="text-sm text-muted">{label}</p>
      <p className={cx('num mt-0.5 text-2xl font-semibold', tone === 'alert' && 'text-selvedge')}>{value}</p>
      {hint && <p className="text-sm text-muted">{hint}</p>}
    </div>
  );
}

function CurrentShift() {
  const { data: shift, mutate } = useSWR<ShiftSummary | null>('/shifts/current', fetcher, { refreshInterval: 30_000 });
  const [moving, setMoving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closed, setClosed] = useState<ShiftSummary | null>(null);

  if (shift === undefined) return <Loading />;

  return (
    <>
      {shift === null ? (
        <Panel className="p-6">
          <OpenShiftForm onOpened={() => mutate()} />
        </Panel>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Panel className="p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  وردية {shift.cashier} <span dir="ltr" className="num text-sm font-normal text-muted">{shiftNumber(shift.seq)}</span>
                </h2>
                <p className="text-sm text-muted">مفتوحة من {formatDateTime(shift.openedAt)}</p>
              </div>
              <div className="flex gap-2">
                <Button onClick={() => setMoving(true)}>حركة في الدرج</Button>
                <Button variant="primary" onClick={() => setClosing(true)}>
                  قفّل الوردية
                </Button>
              </div>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
              <Figure label="المبيعات" value={egp(shift.sales.total)} hint={`${num(shift.sales.count)} فاتورة`} />
              <Figure label="كاش" value={egp(shift.sales.byMethod.CASH)} />
              <Figure label="مرتجعات" value={egp(shift.refunds.total)} hint={refundHint(shift.refunds.byMethod) ?? (shift.refunds.count > 0 ? `${num(shift.refunds.count)} مرتجع` : undefined)} />
              {(shift.exchanges?.count ?? 0) > 0 && <Figure label="استبدال" value={egp(shift.exchanges!.value)} hint={`${num(shift.exchanges!.count)} فاتورة استبدال`} />}
              <Figure label="رصيد أول الوردية" value={egp(shift.openingCash)} />
              {(shift.collections?.count ?? 0) > 0 && <Figure label="تحصيل وعربون" value={egp(shift.collections!.total)} hint={`${num(shift.collections!.count)} حركة، كاش ${num(shift.collections!.cash)}`} />}
              {(['CARD', 'INSTAPAY', 'WALLET', 'CREDIT'] as PaymentMethod[])
                .filter((method) => shift.sales.byMethod[method] > 0)
                .map((method) => (
                  <Figure key={method} label={paymentLabels[method]} value={egp(shift.sales.byMethod[method])} />
                ))}
            </div>
            {shift.expectedCash !== null && (
              <div className="mt-6 flex items-baseline justify-between border-t border-line pt-4">
                <span className="font-medium">المفروض في الدرج دلوقتي</span>
                <span className="num text-2xl font-semibold">{egp(shift.expectedCash)}</span>
              </div>
            )}
          </Panel>

          <Panel>
            <h2 className="px-6 pt-5 pb-2 text-[17px] font-semibold text-ink">حركات الدرج</h2>
            {shift.movements.length === 0 ? (
              <Empty title="مفيش حركات" hint="سجّل أي مصروف خرج من الدرج أو فلوس اتحطت فيه غير المبيعات." />
            ) : (
              <ul className="divide-y divide-line">
                {shift.movements.map((movement) => (
                  <li key={movement.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate">{movement.reason}</p>
                      <p className="num text-sm text-muted">{formatDateTime(movement.createdAt)}</p>
                    </div>
                    <span className={cx('num font-semibold', movement.amount < 0 ? 'text-selvedge' : 'text-ok')}>
                      {movement.amount < 0 ? '−' : '+'} {num(Math.abs(movement.amount))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}

      {moving && <CashMovementModal onClose={() => setMoving(false)} onDone={() => (setMoving(false), mutate())} />}
      {closing && shift && (
        <CloseShiftModal
          onClose={() => setClosing(false)}
          onDone={(summary) => {
            setClosing(false);
            setClosed(summary);
            mutate(null, { revalidate: false });
          }}
        />
      )}
      {closed && <ShiftReportModal shift={closed} onClose={() => setClosed(null)} />}
    </>
  );
}

function CashMovementModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [direction, setDirection] = useState<'OUT' | 'IN'>('OUT');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');

  async function save() {
    const done = await run(
      () => api('/shifts/current/cash', { body: { direction, amount: Number(amount), reason } }),
      direction === 'OUT' ? 'اتسجّل المصروف' : 'اتسجّل الإيداع',
    );
    if (done) {
      if (direction === 'IN') openDrawerForCashIn();
      onDone();
    }
  }

  return (
    <Modal
      title="حركة في الدرج"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!(Number(amount) > 0) || reason.trim().length < 2} onClick={save}>
            {direction === 'OUT' ? 'سجّل المصروف' : 'سجّل الإيداع'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-1" role="group" aria-label="نوع الحركة">
          {([
            ['OUT', 'خرجت من الدرج'],
            ['IN', 'اتحطت في الدرج'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={direction === value}
              onClick={() => setDirection(value)}
              className={cx(
                'h-10 rounded-tag border font-medium transition-colors',
                direction === value ? 'border-denim bg-denim-soft text-denim' : 'border-line text-muted hover:border-denim',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Field label="المبلغ">
          <Input type="number" min={0} dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="السبب" hint={direction === 'OUT' ? 'مثلاً: أكياس، مواصلات، توريد للخزنة.' : 'مثلاً: فكّة زيادة.'}>
          <Input value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function CloseShiftModal({ onClose, onDone }: { onClose: () => void; onDone: (summary: ShiftSummary) => void }) {
  const { busy, run } = useAction();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const { accounts, mapping } = useAccounts();
  // Where the drawer's cash goes at the end of the day; the main safe unless told otherwise.
  const [depositTo, setDepositTo] = useState<string | null>(null);
  const target = depositTo ?? mapping?.safe ?? '';

  async function close() {
    const summary = await run(() => api<ShiftSummary>('/shifts/current/close', { body: { countedCash: Number(counted), note: note || undefined, depositTo: target || undefined } }));
    if (summary) onDone(summary);
  }

  return (
    <Modal
      title="تقفيل الوردية"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={counted === ''} onClick={close}>
            قفّل الوردية
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-muted">عدّ كل الفلوس اللي في الدرج واكتب الإجمالي. بعد التقفيل هيظهر الفرق، ومش هتقدر تبيع غير لما تفتح وردية جديدة.</p>
        <Field label="الفلوس اللي في الدرج">
          <Input type="number" min={0} dir="ltr" autoFocus value={counted} onChange={(event) => setCounted(event.target.value)} className="h-12 text-xl" />
        </Field>
        <Field label="الفلوس هتتورّد لـ" hint="المبلغ المعدود بيتضاف على الحساب ده ويظهر في حركة الخزنة.">
          <Select value={target} onChange={(event) => setDepositTo(event.target.value)}>
            <option value="">هتفضل في الدرج</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Input value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

interface PastShift {
  id: string;
  seq: number;
  cashier: string;
  openedAt: string;
  closedAt: string;
  expectedCash: number;
  countedCash: number;
}

function History({ showCashier }: { showCashier: boolean }) {
  const { data: shifts } = useSWR<PastShift[]>('/shifts', fetcher);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: detail } = useSWR<ShiftSummary>(openId ? `/shifts/${openId}` : null, fetcher);

  if (!shifts) return <Loading />;
  return (
    <Panel>
      {shifts.length === 0 ? (
        <Empty title="لسه مفيش ورديات اتقفلت" hint="أول وردية تقفلها هتظهر هنا بالمعدود والفرق." />
      ) : (
        <ul className="divide-y divide-line">
          {shifts.map((shift) => (
            <li key={shift.id}>
              <button type="button" onClick={() => setOpenId(shift.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-start hover:bg-subtle">
                <span dir="ltr" className="num w-16 font-medium">{shiftNumber(shift.seq)}</span>
                {showCashier && <span className="w-20 truncate">{shift.cashier}</span>}
                <span className="num min-w-0 flex-1 text-sm text-muted">
                  {formatDateTime(shift.openedAt)} ← {formatDateTime(shift.closedAt)}
                </span>
                <CashDifference expected={shift.expectedCash} counted={shift.countedCash} className="text-sm font-medium" />
                <span className="num w-24 text-end font-semibold">{egp(shift.countedCash)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {openId && detail && <ShiftReportModal shift={detail} onClose={() => setOpenId(null)} />}
    </Panel>
  );
}

/** Where refunded money went, when any of it went back by transfer instead of from the drawer. */
function refundHint(byMethod: Partial<Record<PaymentMethod, number>> | undefined) {
  const parts = (Object.entries(byMethod ?? {}) as [PaymentMethod, number][]).filter(([, amount]) => amount > 0);
  return parts.length ? parts.map(([method, amount]) => `${paymentLabels[method]} ${num(amount)}`).join('، ') : undefined;
}

interface Tally {
  key: string;
  total: number;
  count: number;
}

interface Report {
  sales: { count: number; total: number; discounts: number; pieces: number };
  refunds: { count: number; total: number; byMethod?: Tally[] };
  exchanges?: { count: number; value: number };
  net: number;
  byMethod: Tally[];
  byCashier: Tally[];
  topModels: Tally[];
  online: { count: number; total: number };
  shifts: { id: string; seq: number; cashier: string; closedAt: string | null; expectedCash: number | null; countedCash: number | null }[];
}

const localToday = () => new Date().toLocaleDateString('en-CA');

function TallyList({ title, rows, label, unit }: { title: string; rows: Tally[]; label?: (key: string) => string; unit: string }) {
  const peak = Math.max(...rows.map((row) => row.total), 1);
  return (
    <Panel>
      <h2 className="px-6 pt-5 pb-2 text-[17px] font-semibold text-ink">{title}</h2>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-muted">مفيش مبيعات في اليوم ده.</p>
      ) : (
        <ul className="space-y-3 p-5">
          {rows.map((row) => (
            <li key={row.key}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate">{label ? label(row.key) : row.key}</span>
                <span className="shrink-0 text-sm text-muted">
                  <span className="num">{num(row.count)}</span> {unit}
                  <span className="num ms-3 font-semibold text-ink">{egp(row.total)}</span>
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-canvas">
                <div className="h-full rounded-full bg-denim" style={{ width: `${(row.total / peak) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function DailyReport() {
  const [date, setDate] = useState(localToday);
  const { data: report } = useSWR<Report>(`/reports/daily?date=${date}`, fetcher, { keepPreviousData: true });

  return (
    <div className="space-y-4">
      <div className="max-w-52">
        <Field label="اليوم">
          <Input type="date" dir="ltr" max={localToday()} value={date} onChange={(event) => event.target.value && setDate(event.target.value)} />
        </Field>
      </div>
      {!report ? (
        <Loading />
      ) : (
        <>
          <Panel className="p-6">
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
              <div className="col-span-2">
                <p className="text-sm text-muted">صافي مبيعات المحل</p>
                <p className="num mt-0.5 text-4xl font-semibold">{egp(report.net)}</p>
                <p className="text-sm text-muted">
                  {num(report.sales.count)} فاتورة — {num(report.sales.pieces)} قطعة
                </p>
              </div>
              <Figure
                label="مرتجعات"
                value={egp(report.refunds.total)}
                hint={report.refunds.byMethod?.length ? report.refunds.byMethod.map((row) => `${paymentLabels[row.key as PaymentMethod] ?? row.key} ${num(row.total)}`).join('، ') : report.refunds.count > 0 ? `${num(report.refunds.count)} مرتجع` : undefined}
              />
              <Figure label="خصومات" value={egp(report.sales.discounts)} />
            </div>
            <p className="mt-5 border-t border-line pt-4 text-muted">
              {(report.exchanges?.count ?? 0) > 0 && (
                <>
                  فواتير الاستبدال: <span className="num font-semibold text-ink">{num(report.exchanges!.count)}</span> بقيمة مرتجعة <span className="num font-semibold text-ink">{egp(report.exchanges!.value)}</span>
                  <br />
                </>
              )}
              طلبات الأونلاين في نفس اليوم: <span className="num font-semibold text-ink">{num(report.online.count)}</span> طلب بقيمة{' '}
              <span className="num font-semibold text-ink">{egp(report.online.total)}</span>
            </p>
          </Panel>
          <div className="grid gap-4 lg:grid-cols-2">
            <TallyList title="طرق الدفع" rows={report.byMethod} unit="فاتورة" label={(key) => paymentLabels[key as PaymentMethod] ?? key} />
            <TallyList title="الكاشير" rows={report.byCashier} unit="فاتورة" />
          </div>
          <TallyList title="أكتر الموديلات مبيعًا" rows={report.topModels} unit="قطعة" />
          <Panel>
            <h2 className="px-6 pt-5 pb-2 text-[17px] font-semibold text-ink">ورديات اليوم</h2>
            {report.shifts.length === 0 ? (
              <p className="px-5 py-6 text-muted">مفيش ورديات اتفتحت في اليوم ده.</p>
            ) : (
              <ul className="divide-y divide-line">
                {report.shifts.map((shift) => (
                  <li key={shift.id} className="flex items-center gap-4 px-6 py-3.5">
                    <span dir="ltr" className="num w-16 font-medium">{shiftNumber(shift.seq)}</span>
                    <span className="flex-1">{shift.cashier}</span>
                    {shift.closedAt && shift.expectedCash !== null && shift.countedCash !== null ? (
                      <>
                        <CashDifference expected={shift.expectedCash} counted={shift.countedCash} className="text-sm font-medium" />
                        <span className="num w-24 text-end font-semibold">{egp(shift.countedCash)}</span>
                      </>
                    ) : (
                      <span className="text-sm text-muted">لسه مفتوحة</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
