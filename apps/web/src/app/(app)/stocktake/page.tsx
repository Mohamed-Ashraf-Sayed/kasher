'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { ArrowRight, ScanBarcode } from 'lucide-react';
import { cleanScan, isScanEnd, scannerSettings } from '@/lib/devices';
import { ApiError, api, fetcher } from '@/lib/api';
import { formatDateTime, num, sum } from '@/lib/format';
import { Badge, Button, Empty, ErrorNote, Loading, PageHeader, Panel, Swatch, cx, useAction, useToast } from '@/components/ui';
import { useUser } from '@/components/shell';

interface StocktakeRow {
  id: string;
  seq: number;
  status: 'OPEN' | 'APPLIED' | 'CANCELLED';
  createdAt: string;
  appliedAt: string | null;
  _count: { counts: number };
}

interface Line {
  variantId: string;
  name: string;
  modelCode: string;
  color: string;
  colorHex: string | null;
  size: string;
  barcode: string | null;
  system: number;
  counted: number | null;
}

interface Stocktake {
  id: string;
  seq: number;
  status: StocktakeRow['status'];
  lines: Line[];
}

const statusLabel = { OPEN: 'مفتوح', APPLIED: 'معتمد', CANCELLED: 'ملغي' };

export default function StocktakePage() {
  const user = useUser();
  const isAdmin = user.capabilities.includes('catalog');
  const { busy, run } = useAction();
  const { data: list, mutate } = useSWR<StocktakeRow[]>(isAdmin ? '/stocktakes' : null, fetcher);
  const open = list?.find((row) => row.status === 'OPEN');

  if (user.id && !isAdmin) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="الجرد لأمين المخزن أو المدير." />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="جرد بالسكانر"
        description="امسح باركود كل قطعة على الرف. المخزون مبيتغيرش غير لما تراجع الفروق وتعتمد الجرد."
        actions={
          <Link href="/products" className="inline-flex h-10 items-center gap-2 rounded-tag px-3 font-medium text-denim hover:bg-denim-soft">
            <ArrowRight className="size-4" aria-hidden />
            الموديلات
          </Link>
        }
      />
      {!list ? (
        <Loading />
      ) : open ? (
        <Counting id={open.id} onClosed={() => mutate()} />
      ) : (
        <>
          <Panel className="p-6">
            <p className="font-display text-lg font-semibold">مفيش جرد مفتوح</p>
            <p className="mt-1 max-w-[52ch] text-muted">الأفضل تجرد والمحل مقفول أو البيع واقف، عشان اللي يتباع وقت العدّ ميطلعش عجز.</p>
            <Button variant="primary" className="mt-4" busy={busy} onClick={async () => (await run(() => api('/stocktakes', { body: {} }), 'بدأ الجرد')) && mutate()}>
              ابدأ جرد جديد
            </Button>
          </Panel>
          {list.length > 0 && (
            <Panel className="mt-4">
              <h2 className="px-6 pt-5 pb-2 text-[17px] font-semibold text-ink">جرد سابق</h2>
              <ul className="divide-y divide-line">
                {list.map((row) => (
                  <li key={row.id} className="flex items-center gap-4 px-6 py-3.5">
                    <span className="num font-medium">جرد رقم {row.seq}</span>
                    <Badge tone={row.status === 'APPLIED' ? 'ok' : 'neutral'}>{statusLabel[row.status]}</Badge>
                    <span className="flex-1 text-sm text-muted">
                      <span className="num">{num(row._count.counts)}</span> قطعة مختلفة اتعدّت
                    </span>
                    <span className="num text-sm text-muted">{formatDateTime(row.appliedAt ?? row.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function Counting({ id, onClosed }: { id: string; onClosed: () => void }) {
  const notify = useToast();
  const { busy, run } = useAction();
  const input = useRef<HTMLInputElement>(null);
  const { data: stocktake, mutate } = useSWR<Stocktake>(`/stocktakes/${id}`, fetcher);
  const [code, setCode] = useState('');
  const [last, setLast] = useState<{ name: string; color: string; size: string; counted: number; system: number } | null>(null);
  const [view, setView] = useState<'diff' | 'all' | 'uncounted'>('diff');
  const [zeroUncounted, setZeroUncounted] = useState(false);

  const lines = stocktake?.lines ?? [];
  const stats = useMemo(() => {
    const counted = lines.filter((line) => line.counted !== null);
    return {
      counted: counted.length,
      pieces: sum(counted, (line) => line.counted ?? 0),
      shortage: sum(counted, (line) => Math.max(0, line.system - (line.counted ?? 0))),
      surplus: sum(counted, (line) => Math.max(0, (line.counted ?? 0) - line.system)),
      uncounted: lines.filter((line) => line.counted === null && line.system > 0).length,
    };
  }, [lines]);

  async function scan() {
    const value = cleanScan(code, scannerSettings());
    if (!value) return;
    setCode('');
    try {
      setLast(await api('/stocktakes/' + id + '/scan', { body: { code: value } }));
      mutate();
    } catch (error) {
      setLast(null);
      notify(error instanceof ApiError ? error.message : 'تعذّر تسجيل القطعة', 'error');
    }
    input.current?.focus();
  }

  async function setCount(variantId: string, counted: number | null) {
    await run(() => api(`/stocktakes/${id}/counts`, { method: 'PUT', body: { variantId, counted } }));
    mutate();
  }

  async function apply() {
    const warning = zeroUncounted
      ? `تعتمد الجرد؟ ${stats.uncounted} قطعة متعدّتش هتتصفّر.`
      : 'تعتمد الجرد؟ المخزون هيتعدّل للقطع اللي اتعدّت بس.';
    if (!window.confirm(warning)) return;
    const result = await run(() => api<{ changed: number; shortage: number; surplus: number }>(`/stocktakes/${id}/apply`, { body: { zeroUncounted } }));
    if (result) {
      notify(`اتعتمد الجرد: ${result.changed} قطعة اتعدّلت — عجز ${result.shortage}، زيادة ${result.surplus}`);
      onClosed();
    }
  }

  if (!stocktake) return <Loading />;

  const shown = lines.filter((line) =>
    view === 'all' ? true : view === 'uncounted' ? line.counted === null && line.system > 0 : line.counted !== null && line.counted !== line.system,
  );

  return (
    <>
      <Panel className="p-5">
        <div className="relative">
          <ScanBarcode className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <input
            ref={input}
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value)}
            onKeyDown={(event) => {
              if (!isScanEnd(event.key, scannerSettings()) || (event.key === 'Tab' && !code.trim())) return;
              event.preventDefault();
              scan();
            }}
            aria-label="امسح باركود القطعة"
            placeholder="امسح باركود القطعة — كل مسحة بتزوّد العدّ واحد"
            className="h-14 w-full rounded-tag border border-line bg-surface ps-12 pe-4 text-lg placeholder:text-muted/70 focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
          />
        </div>
        <p className="mt-3 min-h-7 text-lg" aria-live="polite">
          {last ? (
            <>
              <span className="font-medium">{last.name}</span> <span className="text-muted">{last.color}</span> <span className="num">{last.size}</span> — اتعدّ{' '}
              <span className="num font-display text-2xl font-semibold text-denim">{last.counted}</span>
              <span className="text-muted"> والسيستم بيقول </span>
              <span className="num">{last.system}</span>
            </>
          ) : (
            <span className="text-muted">جرد رقم {stocktake.seq} مفتوح. ابدأ امسح.</span>
          )}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-4">
          {[
            ['قطع اتعدّت', stats.pieces, ''],
            ['عجز', stats.shortage, stats.shortage > 0 ? 'text-selvedge' : ''],
            ['زيادة', stats.surplus, stats.surplus > 0 ? 'text-warn' : ''],
            ['لسه متعدّش', stats.uncounted, ''],
          ].map(([label, value, tone]) => (
            <div key={label as string}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className={cx('num text-2xl font-semibold', tone as string)}>{num(value as number)}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <div className="mt-4 mb-2 flex flex-wrap items-center gap-1">
        {([
          ['diff', 'الفروق'],
          ['uncounted', 'لسه متعدّش'],
          ['all', 'كل القطع'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={view === value}
            onClick={() => setView(value)}
            className={cx('rounded-tag px-3 py-1.5 text-sm font-medium', view === value ? 'bg-denim text-white' : 'text-body hover:bg-hover')}
          >
            {label}
          </button>
        ))}
      </div>

      <Panel>
        {shown.length === 0 ? (
          <Empty title={view === 'diff' ? 'مفيش فروق لحد دلوقتي' : view === 'uncounted' ? 'كل القطع اتعدّت' : 'مفيش قطع'} hint={view === 'diff' ? 'أي قطعة عدّها مختلف عن السيستم هتظهر هنا.' : undefined} />
        ) : (
          <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
            {shown.map((line) => {
              const difference = line.counted === null ? null : line.counted - line.system;
              return (
                <li key={line.variantId} className="flex items-center gap-3 px-5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{line.name}</p>
                    <p className="flex items-center gap-1.5 text-sm text-muted">
                      <Swatch hex={line.colorHex} size={11} />
                      {line.color}
                      <span className="num rounded-md bg-subtle px-1.5 py-px text-xs font-medium text-body ring-1 ring-line ring-inset">{line.size}</span>
                      <span dir="ltr" className="num hidden sm:inline">{line.barcode}</span>
                    </p>
                  </div>
                  <span className="w-16 text-center text-sm text-muted">
                    السيستم <span className="num block text-base text-ink">{line.system}</span>
                  </span>
                  <label className="w-20 text-center text-sm text-muted">
                    المعدود
                    <input
                      type="number"
                      min={0}
                      dir="ltr"
                      aria-label={`المعدود من ${line.name} ${line.color} ${line.size}`}
                      defaultValue={line.counted ?? ''}
                      key={`${line.variantId}-${line.counted}`}
                      placeholder="–"
                      onBlur={(event) => {
                        const next = event.target.value === '' ? null : Math.max(0, Math.floor(Number(event.target.value)));
                        if (next !== line.counted) setCount(line.variantId, next);
                      }}
                      className="num block h-9 w-full rounded-tag border border-line bg-surface text-center text-base text-ink focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
                    />
                  </label>
                  <span dir="ltr" className={cx('num w-12 text-start text-lg font-semibold', difference === null || difference === 0 ? 'text-muted' : difference < 0 ? 'text-selvedge' : 'text-warn')}>
                    {difference === null ? '' : difference > 0 ? `+${difference}` : difference}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-5 accent-denim" checked={zeroUncounted} onChange={(event) => setZeroUncounted(event.target.checked)} />
          صفّر القطع اللي متعدّتش (<span className="num">{num(stats.uncounted)}</span>)
        </label>
        <span className="flex-1" />
        <Button variant="danger" busy={busy} onClick={async () => window.confirm('تلغي الجرد؟ كل اللي اتعدّ هيتمسح والمخزون مش هيتغير.') && (await run(() => api(`/stocktakes/${id}/cancel`, { method: 'POST' }), 'اتلغى الجرد')) && onClosed()}>
          إلغاء الجرد
        </Button>
        <Button variant="primary" busy={busy} disabled={stats.counted === 0 && !zeroUncounted} onClick={apply}>
          اعتمد الجرد
        </Button>
      </div>
    </>
  );
}
