'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { Check, Maximize2, RotateCcw, Shirt, Shuffle, Sparkles, UserRound, X } from 'lucide-react';
import { api, ApiError, fetcher } from '@/lib/api';
import { egp, num, sum, shopNameParts } from '@/lib/format';

type Slot = 'top' | 'bottom' | 'layer' | 'suit' | 'shoes' | 'extra';

interface Piece {
  id: string;
  modelCode: string;
  name: string;
  section: string;
  kind: string | null;
  slot: Slot;
  price: number;
  oldPrice: number | null;
  image: string | null;
  colors: { name: string; hex: string | null; sizes: string[] }[];
}

type Look = Partial<Record<Slot, Piece>>;

const SLOT_LABELS: Record<Slot, string> = { layer: 'جاكيت', top: 'قميص أو تيشيرت', bottom: 'بنطلون', suit: 'بدلة', shoes: 'حذاء', extra: 'إكسسوار' };
/** A casual look is built piece by piece; a suit already covers the jacket and the trousers. */
const SLOTS: Record<'casual' | 'suit', Slot[]> = { casual: ['layer', 'top', 'bottom', 'shoes', 'extra'], suit: ['suit', 'top', 'shoes', 'extra'] };
const IDLE_MS = 120_000;

function Photo({ piece, className }: { piece: Piece; className?: string }) {
  if (piece.image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={piece.image} alt="" loading="lazy" draggable={false} className={`object-cover object-top ${className ?? ''}`} />;
  }
  return (
    <div className={`flex ${className ?? ''}`} aria-hidden>
      {piece.colors.map((color) => (
        <span key={color.name} className="h-full flex-1" style={{ background: color.hex ?? '#c9ced8' }} />
      ))}
    </div>
  );
}

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

export default function ShowroomPage() {
  const { data, error } = useSWR<{ store: { name: string }; tryOn?: boolean; products: Piece[] }>('/showroom', fetcher, { refreshInterval: 60_000 });
  const pieces = useMemo(() => data?.products ?? [], [data]);
  const [tab, setTab] = useState<'browse' | 'look'>('browse');
  const [section, setSection] = useState('');
  const [open, setOpen] = useState<Piece | null>(null);
  const [mode, setMode] = useState<'casual' | 'suit'>('casual');
  const [look, setLook] = useState<Look>({});
  const [asking, setAsking] = useState(false);
  /** Pictures of a model wearing a set, by the set's pieces; a set pictured once shows at once the next time. */
  const [shots, setShots] = useState<Record<string, string>>({});
  const [shooting, setShooting] = useState<string | null>(null);
  const [shotError, setShotError] = useState<{ key: string; text: string } | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const sections = useMemo(() => [...new Set(pieces.map((piece) => piece.section))], [pieces]);
  const visible = section ? pieces.filter((piece) => piece.section === section) : pieces;
  const bySlot = useMemo(() => {
    const groups = {} as Record<Slot, Piece[]>;
    for (const piece of pieces) (groups[piece.slot] ??= []).push(piece);
    return groups;
  }, [pieces]);
  const slots = SLOTS[mode].filter((slot) => bySlot[slot]?.length);
  const chosen = slots.map((slot) => look[slot]).filter((piece): piece is Piece => Boolean(piece));
  const total = sum(chosen, (piece) => piece.price);
  const lookKey = chosen.map((piece) => piece.id).sort().join(',');
  const shot = shots[lookKey];
  const canShoot = Boolean(data?.tryOn) && chosen.length > 0 && chosen.every((piece) => piece.image);

  async function shoot() {
    const key = lookKey;
    setShooting(key);
    setShotError(null);
    try {
      const { image } = await api<{ image: string }>('/showroom/look', { method: 'POST', body: { ids: chosen.map((piece) => piece.id) } });
      setShots((current) => ({ ...current, [key]: image }));
    } catch (failure) {
      setShotError({ key, text: failure instanceof ApiError && failure.status !== 0 ? failure.message : 'تعذر الاتصال، حاول مرة أخرى' });
    } finally {
      setShooting((current) => (current === key ? null : current));
    }
  }

  function reset() {
    setTab('browse');
    setSection('');
    setOpen(null);
    setLook({});
    setMode('casual');
    setAsking(false);
    setZoomed(false);
    setShotError(null);
  }

  // A customer walks away without tidying up: after two quiet minutes the screen starts over for the next one.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const wake = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(reset, IDLE_MS);
    };
    wake();
    window.addEventListener('pointerdown', wake);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('pointerdown', wake);
    };
  }, []);

  function wear(piece: Piece) {
    setMode(piece.slot === 'suit' ? 'suit' : piece.slot === 'bottom' || piece.slot === 'layer' ? 'casual' : mode);
    setLook((current) => ({ ...current, [piece.slot]: piece }));
    setOpen(null);
    setTab('look');
  }

  function toggle(slot: Slot, piece: Piece) {
    setLook((current) => ({ ...current, [slot]: current[slot]?.id === piece.id ? undefined : piece }));
  }

  function surprise() {
    const next: Look = {};
    for (const slot of slots) {
      // The jacket and the accessory are extras: leave them out now and then.
      if ((slot === 'layer' || slot === 'extra') && Math.random() < 0.4) continue;
      next[slot] = pick(bySlot[slot]);
    }
    setLook(next);
  }

  if (error) return <main className="grid h-dvh place-items-center bg-denim-deep text-xl text-white">الشاشة غير متصلة بالنظام الآن</main>;

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-canvas text-[17px] select-none">
      <header className="flex shrink-0 items-center gap-4 bg-denim-deep px-6 py-3 text-white">
        <p className="font-display text-2xl font-bold tracking-[0.14em] whitespace-nowrap" dir="ltr">
          {shopNameParts(data?.store.name)[0]}
        </p>
        <nav className="mx-auto flex gap-1 rounded-card bg-white/10 p-1" aria-label="أقسام الشاشة">
          {(
            [
              ['browse', 'كل الأصناف', Shirt],
              ['look', 'نسّق طقمك', Sparkles],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={`flex h-14 items-center gap-2 rounded-tag px-7 text-lg font-semibold ${tab === value ? 'bg-white text-denim-deep' : 'text-white/85'}`}
            >
              <Icon className="size-5" />
              {label}
              {value === 'look' && chosen.length > 0 && <span className="num rounded-full bg-denim px-2.5 text-base text-white">{num(chosen.length)}</span>}
            </button>
          ))}
        </nav>
        <button type="button" onClick={reset} className="flex h-14 items-center gap-2 rounded-tag px-5 text-base font-medium text-white/85 ring-1 ring-white/25">
          <RotateCcw className="size-5" />
          ابدأ من جديد
        </button>
      </header>

      {tab === 'browse' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap gap-2 px-6 pt-5 pb-4">
            {['', ...sections].map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={section === name}
                onClick={() => setSection(name)}
                className={`h-14 rounded-full px-6 text-lg font-semibold ${section === name ? 'bg-denim text-white' : 'bg-surface text-ink ring-1 ring-line-strong'}`}
              >
                {name || 'الكل'}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-5">
              {visible.map((piece) => (
                <button key={piece.id} type="button" onClick={() => setOpen(piece)} className="overflow-hidden rounded-card bg-surface text-start shadow-card active:scale-[0.98]">
                  <Photo piece={piece} className="aspect-[3/4] w-full" />
                  <span className="block p-4">
                    <span className="block truncate text-lg font-semibold">{piece.name}</span>
                    <span className="mt-1 flex items-baseline gap-2">
                      <span className="num text-xl font-bold text-denim">{egp(piece.price)}</span>
                      {piece.oldPrice && <s className="num text-base text-muted">{num(piece.oldPrice)}</s>}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 max-lg:flex-col">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-5" aria-label="اختيار القطع">
            <div className="flex shrink-0 items-center gap-3">
              <div className="flex gap-1 rounded-card bg-subtle p-1 ring-1 ring-line">
                {(
                  [
                    ['casual', 'قطعة على قطعة'],
                    ['suit', 'بدلة كاملة'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={mode === value}
                    onClick={() => setMode(value)}
                    className={`h-12 rounded-tag px-6 text-base font-semibold ${mode === value ? 'bg-denim text-white' : 'text-ink'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-base text-muted">اسحب كل صف واضغط على القطعة التي تعجبك</p>
            </div>
            {slots.map((slot) => (
              <div key={slot} className="flex min-h-0 flex-1 items-stretch gap-3">
                <p className="flex w-24 shrink-0 items-center text-base font-semibold text-ink">{SLOT_LABELS[slot]}</p>
                <div className="flex min-w-0 flex-1 snap-x gap-3 overflow-x-auto overscroll-x-contain pb-1">
                  {bySlot[slot].map((piece) => {
                    const on = look[slot]?.id === piece.id;
                    return (
                      <button
                        key={piece.id}
                        type="button"
                        aria-pressed={on}
                        aria-label={`${piece.name} ${egp(piece.price)}`}
                        onClick={() => toggle(slot, piece)}
                        className={`relative aspect-[4/5] h-full min-h-24 shrink-0 snap-start overflow-hidden rounded-card bg-surface ${on ? 'ring-4 ring-denim' : 'ring-1 ring-line'}`}
                      >
                        <Photo piece={piece} className="size-full" />
                        <span className="num absolute inset-x-0 bottom-0 bg-denim-deep/80 py-1 text-center text-sm font-semibold text-white">{egp(piece.price)}</span>
                        {on && (
                          <span className="absolute top-2 left-2 grid size-8 place-items-center rounded-full bg-denim text-white">
                            <Check className="size-5" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>

          <aside className="flex shrink-0 flex-col border-line bg-surface p-5 max-lg:max-h-[45dvh] max-lg:border-t lg:w-[27rem] lg:border-s" aria-label="طقمك">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">طقمك</h2>
              <button type="button" onClick={surprise} className="flex h-12 items-center gap-2 rounded-tag px-4 text-base font-semibold text-denim ring-1 ring-denim/40">
                <Shuffle className="size-5" />
                اقترح طقمًا
              </button>
            </div>
            {chosen.length === 0 ? (
              <p className="m-auto max-w-56 text-center text-lg text-muted">اختر قطعة من كل صف وشاهد الطقم كاملًا هنا</p>
            ) : (
              <>
                <div className="relative mt-4 flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-card bg-subtle ring-1 ring-line">
                  {shot ? (
                    <button type="button" aria-label="كبّر صورة الطقم" onClick={() => setZoomed(true)} className="relative size-full">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={shot} alt="الطقم على موديل" draggable={false} className="size-full object-contain" />
                      <span className="absolute top-3 left-3 grid size-11 place-items-center rounded-full bg-denim-deep/70 text-white">
                        <Maximize2 className="size-5" />
                      </span>
                    </button>
                  ) : (
                    chosen
                      .filter((piece) => piece.slot !== 'extra' && piece.slot !== 'layer')
                      .map((piece) => (
                        <Photo key={piece.id} piece={piece} className={`min-h-0 w-full ${piece.slot === 'shoes' ? 'flex-[3] !object-center' : piece.slot === 'suit' ? 'flex-[9]' : piece.slot === 'bottom' ? 'flex-[5] !object-center' : 'flex-[5]'}`} />
                      ))
                  )}
                  {shooting === lookKey && (
                    <div className="absolute inset-0 grid place-items-center bg-denim-deep/75 p-6 text-center text-white" role="status">
                      <div>
                        <UserRound className="mx-auto size-12 animate-pulse" />
                        <p className="mt-3 text-xl font-bold">يجري تجهيز صورة الطقم</p>
                        <p className="mt-1 text-base text-white/80">تظهر خلال ثوانٍ</p>
                        <span className="mx-auto mt-4 block h-1.5 w-40 overflow-hidden rounded-full bg-white/25">
                          <span className="block h-full w-1/3 animate-[slide_1.4s_ease-in-out_infinite] rounded-full bg-white motion-reduce:animate-none" />
                        </span>
                      </div>
                    </div>
                  )}
                </div>
                {canShoot && !shot && (
                  <button type="button" disabled={shooting === lookKey} onClick={shoot} className="mt-3 flex h-14 shrink-0 items-center justify-center gap-2 rounded-card text-lg font-bold text-denim ring-2 ring-denim active:bg-denim-soft disabled:opacity-50">
                    <UserRound className="size-6" />
                    شاهد الطقم على موديل
                  </button>
                )}
                {shotError?.key === lookKey && !shot && <p className="mt-2 shrink-0 text-center text-base text-selvedge" role="alert">{shotError.text}</p>}
                <ul className="mt-3 max-h-[26%] shrink-0 space-y-2 overflow-y-auto">
                  {chosen.map((piece) => (
                    <li key={piece.id} className="flex items-center gap-3">
                      <Photo piece={piece} className="size-12 shrink-0 rounded-tag" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold">{piece.name}</span>
                        <span className="num block text-sm text-muted" dir="ltr">
                          {piece.modelCode}
                        </span>
                      </span>
                      <span className="num text-base font-semibold">{egp(piece.price)}</span>
                      <button type="button" aria-label={`احذف ${piece.name} من الطقم`} onClick={() => toggle(piece.slot, piece)} className="grid size-11 place-items-center rounded-tag text-muted ring-1 ring-line">
                        <X className="size-5" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
                  <span className="text-lg font-semibold">سعر الطقم</span>
                  <span className="num text-3xl font-bold text-denim">{egp(total)}</span>
                </div>
                <button type="button" onClick={() => setAsking(true)} className="mt-3 h-16 rounded-card bg-denim text-xl font-bold text-white active:bg-denim-strong">
                  اطلب المقاسات من البائع
                </button>
              </>
            )}
          </aside>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-20 grid place-items-center bg-denim-deep/60 p-6" role="dialog" aria-modal aria-label={open.name} onClick={() => setOpen(null)}>
          <div className="flex max-h-full w-full max-w-4xl overflow-hidden rounded-card bg-surface shadow-lift max-md:flex-col" onClick={(event) => event.stopPropagation()}>
            <Photo piece={open} className="w-1/2 max-md:h-72 max-md:w-full" />
            <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-7">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-base text-muted">{[open.section, open.kind].filter(Boolean).join(' / ')}</p>
                  <h2 className="mt-1 text-3xl font-bold">{open.name}</h2>
                  <p className="num text-base text-muted" dir="ltr">
                    {open.modelCode}
                  </p>
                </div>
                <button type="button" aria-label="إغلاق" onClick={() => setOpen(null)} className="grid size-14 shrink-0 place-items-center rounded-full ring-1 ring-line-strong">
                  <X className="size-6" />
                </button>
              </div>
              <p className="flex items-baseline gap-3">
                <span className="num text-4xl font-bold text-denim">{egp(open.price)}</span>
                {open.oldPrice && <s className="num text-xl text-muted">{egp(open.oldPrice)}</s>}
              </p>
              <div className="space-y-3">
                <p className="text-lg font-semibold">الألوان والمقاسات المتاحة الآن</p>
                {open.colors.map((color) => (
                  <div key={color.name} className="flex flex-wrap items-center gap-2">
                    <span className="flex w-28 items-center gap-2 text-base font-medium">
                      <span className="size-6 rounded-full ring-1 ring-line-strong" style={{ background: color.hex ?? '#c9ced8' }} />
                      {color.name}
                    </span>
                    {color.sizes.map((size) => (
                      <span key={size} className="num grid h-11 min-w-12 place-items-center rounded-tag bg-subtle px-3 text-base font-semibold ring-1 ring-line">
                        {size}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => wear(open)} className="mt-auto flex h-16 items-center justify-center gap-2 rounded-card bg-denim text-xl font-bold text-white active:bg-denim-strong">
                <Sparkles className="size-6" />
                نسّقه في طقم
              </button>
            </div>
          </div>
        </div>
      )}

      {zoomed && shot && (
        <div className="fixed inset-0 z-20 grid place-items-center bg-denim-deep/85 p-6" role="dialog" aria-modal aria-label="صورة الطقم" onClick={() => setZoomed(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot} alt="الطقم على موديل" draggable={false} className="max-h-full max-w-full rounded-card shadow-lift" />
          <button type="button" aria-label="إغلاق" className="absolute top-6 left-6 grid size-14 place-items-center rounded-full bg-white text-denim-deep">
            <X className="size-6" />
          </button>
        </div>
      )}

      {asking && (
        <div className="fixed inset-0 z-20 grid place-items-center bg-denim-deep/60 p-6" role="dialog" aria-modal aria-label="طلب المقاسات" onClick={() => setAsking(false)}>
          <div className="flex max-h-full w-full max-w-2xl flex-col rounded-card bg-surface p-7 shadow-lift" onClick={(event) => event.stopPropagation()}>
            <h2 className="text-3xl font-bold">اعرض هذه الأكواد على البائع</h2>
            <p className="mt-1 text-lg text-muted">سيحضر لك القطع بمقاسك لتجربها</p>
            <ul className="mt-5 min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {chosen.map((piece) => (
                <li key={piece.id} className="flex items-center gap-4 py-3">
                  <Photo piece={piece} className="size-16 shrink-0 rounded-tag" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-semibold">{piece.name}</span>
                    <span className="block text-base text-muted">{[...new Set(piece.colors.flatMap((color) => color.sizes))].join(' · ')}</span>
                  </span>
                  <span className="num rounded-tag bg-denim-soft px-4 py-2 text-2xl font-bold text-denim-strong" dir="ltr">
                    {piece.modelCode}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-baseline justify-between border-t border-line pt-4">
              <span className="text-lg font-semibold">سعر الطقم</span>
              <span className="num text-3xl font-bold text-denim">{egp(total)}</span>
            </div>
            <button type="button" onClick={() => setAsking(false)} className="mt-5 h-16 rounded-card bg-denim-deep text-xl font-bold text-white">
              رجوع للطقم
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
