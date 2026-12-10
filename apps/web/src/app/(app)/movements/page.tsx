'use client';

import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { ArrowDownToLine, ArrowUpFromLine, Equal, Minus, Plus } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { daysAgoIso, formatDateTime, num, todayIso } from '@/lib/format';
import { Empty, Loading, PageHeader, Panel, SearchField, Select, Swatch, cx } from '@/components/ui';

interface ModelRow {
  id: string;
  modelCode: string;
  name: string;
  image: string | null;
  opening: number;
  in: number;
  out: number;
  closing: number;
  moves: number;
  last: string | null;
}

interface Overview {
  models: ModelRow[];
  totals: { in: number; out: number; moved: number; still: number };
  reasons: { reason: string; pieces: number; count: number }[];
}

interface Card {
  product: { id: string; modelCode: string; name: string; image: string | null; section: string; current: number };
  opening: number;
  in: number;
  out: number;
  closing: number;
  sold: number;
  returned: number;
  days: { date: string; in: number; out: number }[];
  reasons: { reason: string; in: number; out: number; count: number }[];
  variants: { id: string; color: string; colorHex: string | null; size: string; sku: string; opening: number; in: number; out: number; closing: number; current: number }[];
  lines: { id: string; at: string; reason: string; delta: number; balance: number; color: string; size: string; ref: string | null; user: string | null; note: string | null }[];
}

const movementLabels: Record<string, string> = {
  INITIAL: 'رصيد افتتاحي',
  ADJUSTMENT: 'تسوية جرد',
  SALE: 'بيع في المحل',
  SALE_RETURN: 'مرتجع من عميل',
  ONLINE_ORDER: 'طلب أونلاين',
  ONLINE_RETURN: 'مرتجع أونلاين',
  ONLINE_CANCEL: 'إلغاء طلب أونلاين',
  WOO_IMPORT: 'استيراد من الموقع',
  PURCHASE: 'فاتورة شراء',
  PURCHASE_RETURN: 'مرتجع للمورد',
  STOCKTAKE: 'جرد بالماسح',
  RESERVATION: 'حجز بعربون',
  RESERVATION_CANCEL: 'إلغاء حجز',
  DAMAGE: 'تالف',
  GIFT: 'هدية',
};

const PERIODS = [
  { value: '0', label: 'اليوم' },
  { value: '6', label: 'آخر 7 أيام' },
  { value: '29', label: 'آخر 30 يومًا' },
  { value: '89', label: 'آخر 90 يومًا' },
  { value: '364', label: 'آخر سنة' },
];

const dayLabel = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' }).format(new Date(`${iso}T12:00:00`));

/** Days folded into at most `limit` bars, so a year still reads as a chart. */
function fold(days: Card['days'], limit: number) {
  const step = Math.ceil(days.length / limit);
  if (step <= 1) return days.map((day) => ({ ...day, label: dayLabel(day.date) }));
  const out: { date: string; label: string; in: number; out: number }[] = [];
  for (let index = 0; index < days.length; index += step) {
    const group = days.slice(index, index + step);
    out.push({ date: group[0].date, label: `${dayLabel(group[0].date)} – ${dayLabel(group.at(-1)!.date)}`, in: group.reduce((sum, day) => sum + day.in, 0), out: group.reduce((sum, day) => sum + day.out, 0) });
  }
  return out;
}

export default function MovementsPage() {
  const [period, setPeriod] = useState('29');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [only, setOnly] = useState<'all' | 'in' | 'out'>('all');
  const range = `from=${daysAgoIso(Number(period))}&to=${todayIso()}`;
  const { data } = useSWR<Overview>(`/reports/movements?${range}`, fetcher);

  const models = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (data?.models ?? []).filter((model) => !needle || model.name.toLowerCase().includes(needle) || model.modelCode.toLowerCase().includes(needle));
  }, [data, query]);
  const current = selected ?? data?.models[0]?.id ?? null;
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('model');
    if (wanted) setSelected(wanted);
  }, []);
  const { data: card } = useSWR<Card>(current ? `/reports/movements/${current}?${range}` : null, fetcher, { keepPreviousData: true });

  if (!data) return <Loading />;

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader
        title="حركة الأصناف"
        description={`${num(data.totals.moved)} موديل تحرّك في الفترة: دخل ${num(data.totals.in)} قطعة وخرج ${num(data.totals.out)} قطعة. ${num(data.totals.still)} موديل في المخزن بلا أي حركة.`}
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

      <div className="grid gap-4 lg:h-[calc(100dvh-12.6rem)] lg:min-h-[30rem] lg:grid-cols-[19rem_minmax(0,1fr)]">
        <Panel className="flex min-h-0 flex-col max-lg:max-h-80">
          <div className="p-3">
            <SearchField value={query} onChange={setQuery} placeholder="اسم الموديل أو الكود" label="ابحث عن موديل" />
          </div>
          {models.length === 0 ? (
            <Empty title="لا يوجد موديل بهذا الاسم" />
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto border-t border-line">
              {models.map((model) => (
                <li key={model.id}>
                  <button
                    type="button"
                    aria-current={current === model.id}
                    onClick={() => setSelected(model.id)}
                    className={cx('flex w-full items-center gap-3 border-b border-line px-3 py-2.5 text-start transition-colors', current === model.id ? 'bg-denim-soft' : 'hover:bg-hover')}
                  >
                    {model.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={model.image} alt="" loading="lazy" className="size-11 shrink-0 rounded-tag object-cover object-top" />
                    ) : (
                      <span className="size-11 shrink-0 rounded-tag bg-subtle" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold text-ink">{model.name}</span>
                      <span className="num flex items-center gap-2 text-[12.5px] text-muted">
                        <bdo dir="ltr">{model.modelCode}</bdo>
                        {model.in > 0 && <span className="font-semibold text-ok">+{num(model.in)}</span>}
                        {model.out > 0 && <span className="font-semibold text-selvedge">−{num(model.out)}</span>}
                      </span>
                    </span>
                    <span className="shrink-0 text-end">
                      <span className="num block text-[15px] font-bold text-ink">{num(model.closing)}</span>
                      <span className="block text-[11.5px] text-muted">الرصيد</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {!card ? (
          <Panel className="grid place-items-center">
            <Loading />
          </Panel>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-col gap-4">
            {/* The model's balance as the sum it is: what it had, plus what came in, minus what left. */}
            <Panel className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3">
              <div className="flex min-w-0 items-center gap-3 lg:w-52">
                {card.product.image && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={card.product.image} alt="" className="size-14 shrink-0 rounded-tag object-cover object-top" />
                )}
                <div className="min-w-0">
                  <h2 className="truncate text-[17px] font-bold text-ink">{card.product.name}</h2>
                  <p className="truncate text-[13px] text-muted">
                    <bdo dir="ltr" className="num">{card.product.modelCode}</bdo>
                    {card.product.section && ` · ${card.product.section}`}
                  </p>
                </div>
              </div>
              <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <Term label="أول المدة" value={card.opening} />
                <Plus className="size-4 shrink-0 text-faint" aria-hidden />
                <Term label="وارد" value={card.in} tone="in" />
                <Minus className="size-4 shrink-0 text-faint" aria-hidden />
                <Term label="منصرف" value={card.out} tone="out" />
                <Equal className="size-4 shrink-0 text-faint" aria-hidden />
                <Term label="الرصيد" value={card.closing} strong />
              </div>
              <p className="shrink-0 border-line text-[13px] whitespace-nowrap text-muted lg:border-s lg:ps-4">
                بيع <span className="num font-semibold text-ink">{num(card.sold)}</span> قطعة
                <br />
                رجع منها <span className="num font-semibold text-ink">{num(card.returned)}</span>
              </p>
            </Panel>

            <div className="grid shrink-0 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <Panel className="flex h-40 [@media(min-height:860px)]:h-52 flex-col px-5 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[15px] font-bold text-ink">الحركة عبر الفترة</h3>
                  <p className="flex gap-3 text-[12.5px] text-body">
                    <Key className="bg-ok" label="وارد" />
                    <Key className="bg-selvedge" label="منصرف" />
                  </p>
                </div>
                <FlowChart days={fold(card.days, 30)} />
              </Panel>

              <Panel className="flex h-40 [@media(min-height:860px)]:h-52 flex-col px-5 py-3.5">
                <h3 className="text-[15px] font-bold text-ink">أين ذهبت القطع</h3>
                {card.reasons.length === 0 ? (
                  <p className="m-auto text-[14px] text-muted">لا توجد حركة في الفترة</p>
                ) : (
                  <ul className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto">
                    {card.reasons.map((row) => {
                      const peak = Math.max(...card.reasons.map((entry) => entry.in + entry.out), 1);
                      const incoming = row.in >= row.out;
                      return (
                        <li key={row.reason} className="text-[13.5px]">
                          <div className="flex justify-between gap-2">
                            <span className="truncate text-body">{movementLabels[row.reason] ?? row.reason}</span>
                            <span className={cx('num shrink-0 font-semibold', incoming ? 'text-ok' : 'text-selvedge')} dir="ltr">
                              {incoming ? '+' : '−'}
                              {num(row.in + row.out)}
                            </span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-subtle">
                            <div className={cx('h-full rounded-full', incoming ? 'bg-ok' : 'bg-selvedge')} style={{ width: `${Math.max(4, ((row.in + row.out) / peak) * 100)}%` }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Panel>

              <Panel className="flex h-40 [@media(min-height:860px)]:h-52 flex-col px-5 py-3.5">
                <h3 className="text-[15px] font-bold text-ink">الرصيد بالمقاس واللون</h3>
                <ul className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto">
                  {card.variants.map((variant) => (
                    <li key={variant.id} className="flex items-center gap-2 text-[13.5px]">
                      <Swatch hex={variant.colorHex} size={11} />
                      <span className="min-w-0 flex-1 truncate text-body">
                        {variant.color} <span className="num rounded-md bg-subtle px-1.5 py-px text-xs font-medium ring-1 ring-line ring-inset">{variant.size}</span>
                      </span>
                      {variant.in > 0 && <span className="num text-[12.5px] font-semibold text-ok">+{num(variant.in)}</span>}
                      {variant.out > 0 && <span className="num text-[12.5px] font-semibold text-selvedge">−{num(variant.out)}</span>}
                      <span className={cx('num w-9 text-end font-bold', variant.closing <= 0 ? 'text-selvedge' : 'text-ink')}>{num(variant.closing)}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>

            <Panel className="flex min-h-64 flex-1 flex-col lg:min-h-0">
              <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-3">
                <h3 className="text-[15px] font-bold text-ink">
                  كارت الصنف <span className="num text-[13px] font-normal text-muted">{num(card.lines.length)} حركة</span>
                </h3>
                <div className="flex gap-1 rounded-tag bg-subtle p-1" role="group" aria-label="نوع الحركة">
                  {(
                    [
                      ['all', 'الكل'],
                      ['in', 'وارد'],
                      ['out', 'منصرف'],
                    ] as const
                  ).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={only === value} onClick={() => setOnly(value)} className={cx('h-8 rounded-[7px] px-3 text-[13px] font-semibold', only === value ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {card.lines.length === 0 ? (
                <Empty title="لا توجد حركة في هذه الفترة" hint="اختر فترة أطول لعرض الحركات السابقة." />
              ) : (
                <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line">
                  {card.lines
                    .filter((line) => only === 'all' || (only === 'in' ? line.delta > 0 : line.delta < 0))
                    .map((line) => (
                      <li key={line.id} className="flex items-center gap-3 px-5 py-2.5">
                        <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', line.delta > 0 ? 'bg-ok-soft text-ok' : 'bg-selvedge-soft text-selvedge')} aria-hidden>
                          {line.delta > 0 ? <ArrowDownToLine className="size-4" /> : <ArrowUpFromLine className="size-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 text-[14.5px] font-semibold text-ink">
                            {movementLabels[line.reason] ?? line.reason}
                            {line.ref && (
                              <bdo dir="ltr" className="num rounded-md bg-subtle px-1.5 py-px text-[12px] font-medium text-body ring-1 ring-line ring-inset">
                                {line.ref}
                              </bdo>
                            )}
                          </span>
                          <span className="block truncate text-[12.5px] text-muted">
                            {line.color} / <span className="num">{line.size}</span>
                            {line.user && ` · ${line.user}`}
                            {line.note && ` · ${line.note}`} · <span className="num">{formatDateTime(line.at)}</span>
                          </span>
                        </span>
                        <span className={cx('num w-14 shrink-0 text-end text-[15px] font-bold', line.delta > 0 ? 'text-ok' : 'text-selvedge')} dir="ltr">
                          {line.delta > 0 ? '+' : '−'}
                          {num(Math.abs(line.delta))}
                        </span>
                        <span className="w-16 shrink-0 text-end">
                          <span className="num block text-[14.5px] font-semibold text-ink">{num(line.balance)}</span>
                          <span className="block text-[11.5px] text-muted">الرصيد</span>
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}

function Term({ label, value, tone, strong }: { label: string; value: number; tone?: 'in' | 'out'; strong?: boolean }) {
  return (
    <div className={cx('shrink-0 rounded-tag px-3 py-1 text-center', strong && 'bg-denim-soft')}>
      <p className={cx('num text-[22px] leading-tight font-bold', tone === 'in' ? 'text-ok' : tone === 'out' ? 'text-selvedge' : strong ? 'text-denim-strong' : 'text-ink')}>{num(value)}</p>
      <p className="text-[12.5px] whitespace-nowrap text-muted">{label}</p>
    </div>
  );
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cx('size-2.5 rounded-[3px]', className)} aria-hidden />
      {label}
    </span>
  );
}

/** Pieces in above the line, pieces out below it, one column per day. */
function FlowChart({ days }: { days: { date: string; label: string; in: number; out: number }[] }) {
  const peak = Math.max(1, ...days.map((day) => Math.max(day.in, day.out)));
  const busiest = days.reduce((best, day) => (day.in + day.out > best.in + best.out ? day : best), days[0]);
  return (
    <>
      <div className="mt-2 flex min-h-0 flex-1 items-stretch gap-[3px]" role="img" aria-label="الوارد والمنصرف لكل يوم">
        {days.map((day) => (
          <div key={day.date} title={`${day.label}: وارد ${day.in}، منصرف ${day.out}`} className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-1 items-end">{day.in > 0 && <div className="w-full rounded-t-[3px] bg-ok" style={{ height: `${Math.max(6, (day.in / peak) * 100)}%` }} />}</div>
            <div className="h-px bg-line-strong" />
            <div className="flex flex-1 items-start">{day.out > 0 && <div className="w-full rounded-b-[3px] bg-selvedge" style={{ height: `${Math.max(6, (day.out / peak) * 100)}%` }} />}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 flex justify-between gap-3 text-[12px] text-muted">
        <span className="shrink-0 whitespace-nowrap">{days[0]?.label}</span>
        {busiest && busiest.in + busiest.out > 0 && (
          <span className="truncate">
            أعلى حركة {busiest.label}: <span className="num font-semibold text-body">{num(busiest.in + busiest.out)}</span> قطعة
          </span>
        )}
        <span className="shrink-0 whitespace-nowrap">{days.at(-1)?.label}</span>
      </p>
    </>
  );
}
