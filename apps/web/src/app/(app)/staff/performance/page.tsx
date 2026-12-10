'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/lib/api';
import { daysAgoIso, egp, formatDateTime, num, paymentLabels, saleNumber, todayIso } from '@/lib/format';
import { roleLabels, type PaymentMethod, type Role } from '@/lib/types';
import { Avatar } from '@/components/avatar';
import { Donut, Sparkline, hourLabel, seriesColor } from '@/components/charts';
import { shiftNumber } from '@/components/shift';
import { DoorClosed, DoorOpen, FileText, Repeat, ShoppingBag, Undo2 } from 'lucide-react';
import { Empty, Loading, PageHeader, Panel, Select, cx } from '@/components/ui';

interface StaffRow {
  id: string;
  name: string;
  role: Role;
  avatarUrl: string | null;
  invoices: number;
  total: number;
  share: number;
  pieces: number;
  average: number;
  discounts: number;
  refunds: { count: number; amount: number };
  exchanges: number;
  shifts: number;
  hours: number;
  cashDifference: number;
  top: { name: string; pieces: number; value: number } | null;
  days: number[];
}

interface Overview {
  dates: string[];
  totals: { total: number; invoices: number; pieces: number; refunds: number };
  staff: StaffRow[];
}

interface Detail {
  user: { id: string; name: string; role: Role; avatarUrl: string | null };
  summary: { invoices: number; total: number; pieces: number; average: number; discounts: number; discounted: number; refunds: { count: number; amount: number; pieces: number }; exchanges: number; biggest: number };
  days: { date: string; total: number; invoices: number }[];
  /** One line per day the person was in, newest first. */
  daily: { date: string; arrived: string | null; left: string | null; source: 'DEVICE' | 'SHIFT' | 'ACTIVITY' | null; hours: number | null; invoices: number; total: number; pieces: number; returnedPieces: number; refunds: number; exchanges: number }[];
  hours: number[];
  methods: { method: PaymentMethod; total: number }[];
  top: { name: string; pieces: number; value: number }[];
  shifts: {
    id: string;
    seq: number;
    openedAt: string;
    closedAt: string | null;
    invoices: number;
    total: number;
    pieces: number;
    refunds: number;
    returnedPieces: number;
    exchanges: number;
    discounts: number;
    cashOut: number;
    expected: number | null;
    counted: number | null;
    difference: number | null;
    top: { name: string; pieces: number }[];
    methods: { method: PaymentMethod; total: number }[];
  }[];
  returns: { id: string; at: string; sale: number; amount: number; method: PaymentMethod; reason: string | null; pieces: number; exchange: boolean }[];
  sales: { id: string; seq: number; at: string; total: number; pieces: number; method: PaymentMethod; customer: string | null; exchange: boolean; discount: number; items: string[] }[];
  actions: { id: string; at: string; action: string; summary: string }[];
}

const PERIODS = [
  { value: '0', label: 'اليوم' },
  { value: '6', label: 'آخر 7 أيام' },
  { value: '29', label: 'آخر 30 يومًا' },
  { value: '89', label: 'آخر 90 يومًا' },
];

type Log = 'card' | 'daily' | 'shifts' | 'sales' | 'returns' | 'actions';
const weekdayName = (iso: string) => new Intl.DateTimeFormat('ar-EG', { weekday: 'long' }).format(new Date(`${iso}T12:00:00`));
const dayLabel = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' }).format(new Date(`${iso}T12:00:00`));
const timeOnly = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

export default function StaffPerformancePage() {
  const [period, setPeriod] = useState('29');
  const [selected, setSelected] = useState<string | null>(null);
  const [log, setLog] = useState<Log>('card');
  const range = `from=${daysAgoIso(Number(period))}&to=${todayIso()}`;
  const { data } = useSWR<Overview>(`/reports/staff?${range}`, fetcher);
  const current = (selected && data?.staff.some((row) => row.id === selected) ? selected : data?.staff[0]?.id) ?? null;
  const { data: detail } = useSWR<Detail>(current ? `/reports/staff/${current}?${range}` : null, fetcher, { keepPreviousData: true });

  if (!data) return <Loading />;
  const row = data.staff.find((entry) => entry.id === current);
  const timeline = detail ? timelineOf(detail) : [];

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader
        title="حركة الموظفين"
        description={`مبيعات المحل في الفترة ${egp(data.totals.total)} من ${num(data.totals.invoices)} فاتورة و${num(data.totals.pieces)} قطعة، والمرتجع ${egp(data.totals.refunds)}.`}
        actions={
          <Select aria-label="الفترة" value={period} onChange={(event) => setPeriod(event.target.value)}>
            {PERIODS.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </Select>
        }
      />

      {data.staff.length === 0 ? (
        <Panel>
          <Empty title="لا توجد مبيعات أو ورديات في هذه الفترة" hint="اختر فترة أطول." />
        </Panel>
      ) : (
        <div className="grid gap-4 lg:h-[calc(100dvh-12.6rem)] lg:min-h-[32rem] lg:grid-cols-[17.5rem_minmax(0,1fr)]">
          <Panel className="flex min-h-0 flex-col max-lg:max-h-80">
            <h2 className="px-4 pt-4 pb-2 text-[15px] font-bold text-ink">الترتيب بالمبيعات</h2>
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {data.staff.map((entry, index) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={current === entry.id}
                    onClick={() => setSelected(entry.id)}
                    className={cx('block w-full border-t border-line px-4 py-3 text-start transition-colors', current === entry.id ? 'bg-denim-soft' : 'hover:bg-hover')}
                  >
                    <span className="flex items-center gap-3">
                      <span className="relative shrink-0">
                        <Avatar name={entry.name} src={entry.avatarUrl} className="size-10" />
                        <span className="num absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-denim-deep text-[11px] font-bold text-white">{index + 1}</span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14.5px] font-semibold text-ink">{entry.name}</span>
                        <span className="block text-[12.5px] text-muted">{roleLabels[entry.role]}</span>
                      </span>
                      <Sparkline values={[...entry.days].reverse()} width={54} height={26} />
                    </span>
                    <span className="mt-2 flex items-baseline justify-between gap-2">
                      <span className="num text-[16px] font-bold text-ink">{egp(entry.total)}</span>
                      <span className="num text-[12.5px] text-muted">
                        {num(entry.invoices)} فاتورة · {num(entry.pieces)} قطعة
                      </span>
                    </span>
                    <span className="mt-1.5 flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle">
                        <span className="block h-full rounded-full bg-denim" style={{ width: `${Math.max(2, entry.share)}%` }} />
                      </span>
                      <span className="num w-10 text-end text-[12px] font-semibold text-body">{num(entry.share)}%</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Panel>

          {!detail || !row ? (
            <Panel className="grid place-items-center">
              <Loading />
            </Panel>
          ) : (
            <div className="flex min-h-0 min-w-0 flex-col gap-4">
              <Panel className="grid shrink-0 grid-cols-3 gap-x-4 gap-y-3 px-5 py-3 xl:grid-cols-6">
                <Figure label="المبيعات" value={egp(detail.summary.total)} hint={`${num(row.share)}% من المحل`} strong />
                <Figure label="الفواتير" value={num(detail.summary.invoices)} hint={`${num(detail.summary.pieces)} قطعة`} />
                <Figure label="متوسط الفاتورة" value={egp(Math.round(detail.summary.average))} hint={`الأكبر ${num(detail.summary.biggest)}`} />
                <Figure label="الخصومات" value={egp(detail.summary.discounts)} hint={`على ${num(detail.summary.discounted)} فاتورة`} />
                <Figure label="المرتجعات" value={egp(detail.summary.refunds.amount)} hint={`${num(detail.summary.refunds.pieces)} قطعة · ${num(detail.summary.exchanges)} استبدال`} tone={detail.summary.refunds.amount > 0 ? 'out' : undefined} />
                <Figure
                  label="الورديات"
                  value={num(row.shifts)}
                  hint={row.cashDifference === 0 ? `${num(row.hours)} ساعة` : `${row.cashDifference > 0 ? 'زيادة' : 'عجز'} ${num(Math.abs(row.cashDifference))} في الدرج`}
                  tone={row.cashDifference < 0 ? 'out' : undefined}
                />
              </Panel>

              <div className="grid shrink-0 gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <Panel className="flex h-40 [@media(min-height:860px)]:h-52 flex-col px-5 py-3.5">
                  <h3 className="text-[15px] font-bold text-ink">{detail.days.length > 1 ? 'المبيعات يومًا بيوم' : 'المبيعات على ساعات اليوم'}</h3>
                  {detail.days.length > 1 ? (
                    <Columns points={detail.days.map((day) => ({ key: day.date, label: dayLabel(day.date), value: day.total, note: `${day.invoices} فاتورة` }))} />
                  ) : (
                    <Columns points={detail.hours.map((value, hour) => ({ key: String(hour), label: hourLabel(hour), value, note: '' })).filter((_, hour) => hour >= 8)} />
                  )}
                </Panel>

                <Panel className="flex h-40 [@media(min-height:860px)]:h-52 flex-col px-5 py-3.5">
                  <h3 className="text-[15px] font-bold text-ink">طرق الدفع</h3>
                  {detail.methods.length === 0 ? (
                    <p className="m-auto text-[14px] text-muted">لا توجد مبيعات</p>
                  ) : (
                    <div className="flex min-h-0 flex-1 items-center gap-3">
                      <div className="relative size-[92px] shrink-0">
                        <div className="absolute top-0 right-0 origin-top-right scale-[0.7]">
                          <Donut values={detail.methods.map((entry) => entry.total)} label="ج.م" total={num(detail.summary.total)} />
                        </div>
                      </div>
                      <ul className="min-w-0 flex-1 space-y-1.5 text-[13px]">
                        {detail.methods.map((entry, index) => (
                          <li key={entry.method} className="flex items-center gap-1.5">
                            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: seriesColor(index) }} aria-hidden />
                            <span className="min-w-0 flex-1 truncate text-body">{paymentLabels[entry.method]}</span>
                            <span className="num font-semibold">{num(entry.total)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Panel>

                <Panel className="flex h-40 [@media(min-height:860px)]:h-52 flex-col px-5 py-3.5">
                  <h3 className="text-[15px] font-bold text-ink">أكثر الأصناف مبيعًا معه</h3>
                  {detail.top.length === 0 ? (
                    <p className="m-auto text-[14px] text-muted">لا توجد مبيعات</p>
                  ) : (
                    <ol className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto">
                      {detail.top.map((item, index) => (
                        <li key={item.name} className="text-[13.5px]">
                          <div className="flex justify-between gap-2">
                            <span className="truncate text-body">{item.name}</span>
                            <span className="num shrink-0 font-semibold text-ink">
                              {num(item.pieces)} قطعة <span className="font-normal text-muted">· {num(item.value)}</span>
                            </span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-subtle">
                            <div className="h-full rounded-full" style={{ width: `${Math.max(4, (item.pieces / detail.top[0].pieces) * 100)}%`, background: seriesColor(index % 4) }} />
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </Panel>
              </div>

              <Panel className="flex min-h-64 flex-1 flex-col lg:min-h-0">
                <div className="shrink-0 overflow-x-auto px-4 py-3">
                  <h3 className="sr-only">ما قام به {detail.user.name}</h3>
                  <div className="flex w-max gap-1 rounded-tag bg-subtle p-1" role="group" aria-label="نوع السجل">
                    {(
                      [
                        ['card', 'كارت الموظف', timeline.length],
                        ['daily', 'الحضور والمبيعات', detail.daily.length],
                        ['shifts', 'الورديات', detail.shifts.length],
                        ['sales', 'الفواتير', detail.summary.invoices],
                        ['returns', 'المرتجع والاستبدال', detail.returns.length],
                        ['actions', 'سجل العمليات', detail.actions.length],
                      ] as const
                    ).map(([value, label, count]) => (
                      <button key={value} type="button" aria-pressed={log === value} onClick={() => setLog(value)} className={cx('h-8 rounded-[7px] px-3 text-[13px] font-semibold whitespace-nowrap', log === value ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>
                        {label} <span className="num font-normal">{num(count)}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto border-t border-line">
                  {log === 'card' &&
                    (timeline.length === 0 ? (
                      <Empty title="لا توجد حركات في هذه الفترة" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {timeline.map((move) => {
                          const Icon = moveIcons[move.kind];
                          return (
                            <li key={move.id} className="flex items-center gap-3 px-5 py-2.5">
                              <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', moveTones[move.kind])} aria-hidden>
                                <Icon className="size-4" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-x-2 text-[14.5px] font-semibold text-ink">
                                  {move.title}
                                  {move.ref && (
                                    <bdo dir="ltr" className="num rounded-md bg-subtle px-1.5 py-px text-[12px] font-medium text-body ring-1 ring-line ring-inset">
                                      {move.ref}
                                    </bdo>
                                  )}
                                </span>
                                <span className="block truncate text-[12.5px] text-muted">
                                  {move.text && `${move.text} · `}
                                  <span className="num">{formatDateTime(move.at)}</span>
                                </span>
                              </span>
                              {move.pieces !== undefined && (
                                <span className={cx('num w-16 shrink-0 text-end text-[14px] font-bold', move.pieces < 0 ? 'text-selvedge' : 'text-ink')} dir="ltr">
                                  {move.pieces < 0 ? '−' : ''}
                                  {num(Math.abs(move.pieces))} <span className="text-[11.5px] font-normal text-muted">ق</span>
                                </span>
                              )}
                              <span className={cx('num w-24 shrink-0 text-end text-[14.5px] font-bold', move.money === undefined ? 'text-muted' : move.money < 0 ? 'text-selvedge' : 'text-ok')} dir="ltr">
                                {move.money === undefined ? '' : `${move.money < 0 ? '−' : '+'}${num(Math.abs(move.money))}`}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    ))}

                  {log === 'daily' &&
                    (detail.daily.length === 0 ? (
                      <Empty title="لا يوجد حضور أو مبيعات في هذه الفترة" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {detail.daily.map((entry) => (
                          <li key={entry.date} className="grid grid-cols-2 items-center gap-x-4 gap-y-1 px-5 py-2.5 md:grid-cols-[8.5rem_minmax(0,1.2fr)_repeat(3,minmax(0,1fr))]">
                            <div>
                              <p className="text-[14.5px] font-semibold text-ink">{weekdayName(entry.date)}</p>
                              <p className="num text-[12.5px] text-muted">{dayLabel(entry.date)}</p>
                            </div>
                            <div className="text-[13.5px]">
                              {entry.arrived ? (
                                <>
                                  <p className="num font-semibold text-ink">
                                    {entry.source === 'ACTIVITY' ? 'أول حركة' : 'حضر'} {timeOnly(entry.arrived)} · {entry.left ? `${entry.source === 'ACTIVITY' ? 'آخر حركة' : 'انصرف'} ${timeOnly(entry.left)}` : entry.source === 'ACTIVITY' ? 'حركة واحدة' : 'لم يُسجَّل انصراف'}
                                  </p>
                                  <p className="num text-[12.5px] text-muted">
                                    {entry.hours !== null && `${num(entry.hours)} ساعة · `}
                                    {entry.source === 'DEVICE' ? 'من جهاز البصمة' : entry.source === 'SHIFT' ? 'من فتح وتقفيل الوردية' : 'من الفواتير، والوردية مفتوحة من يوم سابق'}
                                  </p>
                                </>
                              ) : (
                                <p className="text-muted">بلا تسجيل حضور</p>
                              )}
                            </div>
                            <Cell label="باع" value={`${num(entry.pieces)} قطعة`} hint={`${num(entry.invoices)} فاتورة`} />
                            <Cell label="المبيعات" value={egp(entry.total)} />
                            <Cell
                              label="مرتجع عنده"
                              value={`${num(entry.returnedPieces)} قطعة`}
                              hint={entry.refunds > 0 || entry.exchanges > 0 ? [entry.refunds > 0 && `ردّ ${num(entry.refunds)}`, entry.exchanges > 0 && `${num(entry.exchanges)} استبدال`].filter(Boolean).join(' · ') : undefined}
                              tone={entry.returnedPieces > 0 ? 'out' : undefined}
                            />
                          </li>
                        ))}
                      </ul>
                    ))}

                  {log === 'shifts' &&
                    (detail.shifts.length === 0 ? (
                      <Empty title="لم يفتح وردية في هذه الفترة" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {detail.shifts.map((shift) => (
                          <li key={shift.id} className="grid gap-x-5 gap-y-1 px-5 py-3 md:grid-cols-[11rem_minmax(0,1fr)_auto] md:items-center">
                            <div>
                              <p className="text-[14.5px] font-semibold text-ink">
                                وردية <bdo dir="ltr" className="num">{shiftNumber(shift.seq)}</bdo>
                              </p>
                              <p className="num text-[12.5px] text-muted">
                                {dayLabel(shift.openedAt.slice(0, 10))} · {timeOnly(shift.openedAt)} ← {shift.closedAt ? timeOnly(shift.closedAt) : 'مفتوحة'}
                              </p>
                            </div>
                            <div className="min-w-0 text-[13px] text-body">
                              <p className="num">
                                <span className="font-bold text-ink">{egp(shift.total)}</span> · {num(shift.invoices)} فاتورة · {num(shift.pieces)} قطعة
                                {shift.methods.length > 0 && ` · ${shift.methods.map((entry) => `${paymentLabels[entry.method]} ${num(entry.total)}`).join('، ')}`}
                              </p>
                              <p className="truncate text-muted">
                                {shift.top.length > 0 ? `الأكثر مبيعًا: ${shift.top.map((item) => `${item.name} (${num(item.pieces)})`).join('، ')}` : 'بلا مبيعات'}
                                {shift.returnedPieces > 0 && ` · مرتجع ${num(shift.returnedPieces)} قطعة${shift.refunds > 0 ? ` بقيمة ${num(shift.refunds)}` : ''}`}
                                {shift.exchanges > 0 && ` · ${num(shift.exchanges)} استبدال`}
                                {shift.discounts > 0 && ` · خصومات ${num(shift.discounts)}`}
                                {shift.cashOut > 0 && ` · مصروف من الدرج ${num(shift.cashOut)}`}
                              </p>
                            </div>
                            <p className={cx('num text-[13px] font-semibold md:text-end', shift.difference === null ? 'text-muted' : shift.difference === 0 ? 'text-ok' : shift.difference > 0 ? 'text-warn' : 'text-selvedge')}>
                              {shift.difference === null ? 'لم تُقفل' : shift.difference === 0 ? 'الدرج مطابق' : `${shift.difference > 0 ? 'زيادة' : 'عجز'} ${num(Math.abs(shift.difference))} ج.م`}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ))}

                  {log === 'sales' &&
                    (detail.sales.length === 0 ? (
                      <Empty title="لا توجد فواتير" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {detail.sales.map((sale) => (
                          <li key={sale.id} className="flex items-center gap-4 px-5 py-2.5">
                            <span className="w-24 shrink-0">
                              <bdo dir="ltr" className="num block text-[14px] font-semibold text-ink">
                                {saleNumber(sale.seq)}
                              </bdo>
                              <span className="num block text-[12px] text-muted">{formatDateTime(sale.at)}</span>
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] text-body">{sale.items.join('، ')}</span>
                              <span className="block truncate text-[12.5px] text-muted">
                                {sale.customer || 'عميل نقدي'} · {paymentLabels[sale.method]}
                                {sale.exchange && ' · فاتورة استبدال'}
                                {sale.discount > 0 && ` · خصم ${num(sale.discount)}`}
                              </span>
                            </span>
                            <span className="num shrink-0 text-[15px] font-bold text-ink">{egp(sale.total)}</span>
                          </li>
                        ))}
                      </ul>
                    ))}

                  {log === 'returns' &&
                    (detail.returns.length === 0 ? (
                      <Empty title="لا يوجد مرتجع أو استبدال" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {detail.returns.map((entry) => (
                          <li key={entry.id} className="flex items-center gap-4 px-5 py-2.5">
                            <span className="min-w-0 flex-1">
                              <span className="block text-[14px] font-semibold text-ink">
                                {entry.exchange ? 'استبدال' : 'مرتجع'} من فاتورة <bdo dir="ltr" className="num">{saleNumber(entry.sale)}</bdo>
                              </span>
                              <span className="block truncate text-[12.5px] text-muted">
                                <span className="num">{num(entry.pieces)}</span> قطعة{entry.reason && ` · ${entry.reason}`} · <span className="num">{formatDateTime(entry.at)}</span>
                              </span>
                            </span>
                            <span className="num shrink-0 text-end text-[14px] font-bold text-selvedge">
                              {entry.amount > 0 ? `− ${egp(entry.amount)}` : 'بلا فرق'}
                              {entry.amount > 0 && <span className="block text-[12px] font-normal text-muted">{paymentLabels[entry.method]}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ))}

                  {log === 'actions' &&
                    (detail.actions.length === 0 ? (
                      <Empty title="لا توجد عمليات مسجلة" hint="يُسجَّل هنا الخصم والمرتجع والاستبدال وتقفيل الوردية وتعديل الأسعار والمخزون." />
                    ) : (
                      <ul className="divide-y divide-line">
                        {detail.actions.map((entry) => (
                          <li key={entry.id} className="flex items-baseline gap-4 px-5 py-2.5">
                            <span className="num w-32 shrink-0 text-[12.5px] text-muted">{formatDateTime(entry.at)}</span>
                            <span className="min-w-0 flex-1 text-[14px] text-body">{entry.summary}</span>
                          </li>
                        ))}
                      </ul>
                    ))}
                </div>
              </Panel>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type MoveKind = 'open' | 'close' | 'sale' | 'exchange' | 'return' | 'action';
interface Move {
  id: string;
  at: string;
  kind: MoveKind;
  title: string;
  ref?: string;
  text?: string;
  pieces?: number;
  money?: number;
}

const moveIcons = { open: DoorOpen, close: DoorClosed, sale: ShoppingBag, exchange: Repeat, return: Undo2, action: FileText } as const;
const moveTones: Record<MoveKind, string> = {
  open: 'bg-denim-soft text-denim-strong',
  close: 'bg-subtle text-body',
  sale: 'bg-ok-soft text-ok',
  exchange: 'bg-warn-soft text-warn',
  return: 'bg-selvedge-soft text-selvedge',
  action: 'bg-subtle text-body',
};
// These are already on the card as the invoice, return or shift line they describe.
const SHOWN_ELSEWHERE = ['sale.return', 'sale.exchange', 'shift.close'];

/** Everything the account did, newest first: the till opened, each invoice, each return, the till closed, and anything else on record. */
function timelineOf(detail: Detail): Move[] {
  const moves: Move[] = [];
  for (const shift of detail.shifts) {
    moves.push({ id: `open-${shift.id}`, at: shift.openedAt, kind: 'open', title: 'فتح الوردية', ref: shiftNumber(shift.seq) });
    if (shift.closedAt) {
      const gap = shift.difference;
      moves.push({
        id: `close-${shift.id}`,
        at: shift.closedAt,
        kind: 'close',
        title: 'تقفيل الوردية',
        ref: shiftNumber(shift.seq),
        text: `${num(shift.invoices)} فاتورة بقيمة ${num(shift.total)} · ${gap === null ? 'بلا عدّ للدرج' : gap === 0 ? 'الدرج مطابق' : `${gap > 0 ? 'زيادة' : 'عجز'} ${num(Math.abs(gap))} ج.م`}`,
      });
    }
  }
  for (const sale of detail.sales) {
    moves.push({
      id: `sale-${sale.id}`,
      at: sale.at,
      kind: sale.exchange ? 'exchange' : 'sale',
      title: sale.exchange ? 'فاتورة استبدال' : 'فاتورة بيع',
      ref: saleNumber(sale.seq),
      text: `${sale.items.join('، ')} · ${paymentLabels[sale.method]}${sale.discount > 0 ? ` · خصم ${num(sale.discount)}` : ''}`,
      pieces: sale.pieces,
      money: sale.total,
    });
  }
  for (const entry of detail.returns) {
    moves.push({
      id: `return-${entry.id}`,
      at: entry.at,
      kind: 'return',
      title: entry.exchange ? 'استلام قطع مستبدلة' : 'مرتجع من عميل',
      ref: saleNumber(entry.sale),
      text: [entry.reason, entry.amount > 0 && `ردّ ${paymentLabels[entry.method]}`].filter(Boolean).join(' · '),
      pieces: -entry.pieces,
      money: entry.amount > 0 ? -entry.amount : undefined,
    });
  }
  for (const entry of detail.actions) {
    if (!SHOWN_ELSEWHERE.includes(entry.action)) moves.push({ id: `action-${entry.id}`, at: entry.at, kind: 'action', title: entry.summary });
  }
  return moves.sort((a, b) => b.at.localeCompare(a.at));
}

function Cell({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'out' }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-muted">{label}</p>
      <p className={cx('num truncate text-[14.5px] font-bold', tone === 'out' ? 'text-selvedge' : 'text-ink')}>{value}</p>
      {hint && <p className="num truncate text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

function Figure({ label, value, hint, strong, tone }: { label: string; value: string; hint?: string; strong?: boolean; tone?: 'out' }) {
  return (
    <div className="min-w-0">
      <p className="text-[12.5px] text-muted">{label}</p>
      <p className={cx('num truncate text-[17.5px] leading-tight font-bold', strong ? 'text-denim-strong' : tone === 'out' ? 'text-selvedge' : 'text-ink')}>{value}</p>
      {hint && <p className="num truncate text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

/** Money per day or per hour as columns; the best one is the dark one and is named under the chart. */
function Columns({ points }: { points: { key: string; label: string; value: number; note: string }[] }) {
  const peak = Math.max(1, ...points.map((point) => point.value));
  const best = points.reduce((top, point) => (point.value > top.value ? point : top), points[0]);
  return (
    <>
      <div className="mt-2 flex min-h-0 flex-1 items-end gap-[3px] border-b border-line-strong" role="img" aria-label="المبيعات عبر الفترة">
        {points.map((point) => (
          <div key={point.key} title={`${point.label}: ${num(point.value)} ج.م ${point.note}`} className="flex h-full min-w-0 flex-1 items-end">
            {point.value > 0 && <div className={cx('w-full rounded-t-[4px]', point === best ? 'bg-denim-deep' : 'bg-denim')} style={{ height: `${Math.max(5, (point.value / peak) * 100)}%` }} />}
          </div>
        ))}
      </div>
      <p className="mt-2 flex justify-between gap-3 text-[12px] text-muted">
        <span className="shrink-0 whitespace-nowrap">{points[0]?.label}</span>
        {best && best.value > 0 && (
          <span className="truncate">
            الأعلى {best.label}: <span className="num font-semibold text-body">{egp(best.value)}</span>
          </span>
        )}
        <span className="shrink-0 whitespace-nowrap">{points.at(-1)?.label}</span>
      </p>
    </>
  );
}
