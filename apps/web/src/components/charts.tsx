'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { egp, num } from '@/lib/format';

export interface DayPoint {
  date: string;
  store: number;
  online: number;
}

const HEIGHT = 264;
const MARGIN = { top: 12, bottom: 30, axis: 46, far: 8 };

/** A round number at or above `value`, so the top gridline is easy to read. */
function niceCeiling(value: number) {
  if (value <= 0) return 100;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= value) ?? 10;
  return step * magnitude;
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' }).format(new Date(iso));
const weekdayLabel = (iso: string) => new Intl.DateTimeFormat('ar-EG', { weekday: 'long' }).format(new Date(iso));

/**
 * Daily sales as stacked columns: the shop below, online on top.
 * Time runs right to left, the way the page reads; the newest day sits at the far end.
 */
export function SalesChart({ series }: { series: DayPoint[] }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const tableId = useId();

  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const top = niceCeiling(Math.max(...series.map((day) => day.store + day.online)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((share) => top * share);
  const plotWidth = Math.max(0, width - MARGIN.axis - MARGIN.far);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const band = series.length ? plotWidth / series.length : 0;
  const bar = Math.min(28, band * 0.56);
  const y = (value: number) => MARGIN.top + plotHeight - (value / top) * plotHeight;
  // Day 0 (oldest) is at the right, beside the axis; the last day is at the left.
  const centre = (index: number) => width - MARGIN.axis - (index + 0.5) * band;
  // Day numbers need about 34px each; with a long range only every nth day is named.
  const labelEvery = Math.max(1, Math.ceil(34 / Math.max(band, 1)));
  const hovered = hover === null ? null : series[hover];

  return (
    <div ref={frame} className="relative" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-describedby={tableId} className="block select-none">
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.far} x2={width - MARGIN.axis} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'stroke-line-strong' : 'stroke-line'} strokeWidth={1} strokeDasharray={tick === 0 ? undefined : '3 4'} />
              <text x={width - MARGIN.axis + 8} y={y(tick)} dominantBaseline="middle" textAnchor="start" direction="ltr" className="num fill-faint text-[11px]">
                {tick >= 1000 ? `${num(tick / 1000)}k` : num(tick)}
              </text>
            </g>
          ))}

          {series.map((day, index) => {
            const x = centre(index) - bar / 2;
            const storeHeight = (day.store / top) * plotHeight;
            const onlineHeight = (day.online / top) * plotHeight;
            const gap = storeHeight > 0 && onlineHeight > 0 ? 2 : 0;
            const isLast = index === series.length - 1;
            return (
              <g key={day.date}>
                {hover === index && <rect x={centre(index) - band / 2} y={MARGIN.top} width={band} height={plotHeight} className="fill-subtle" />}
                {storeHeight > 0 && <Column x={x} y={y(day.store)} width={bar} height={storeHeight} rounded={onlineHeight === 0} className="fill-series-1" />}
                {onlineHeight > 0 && <Column x={x} y={y(day.store + day.online) - gap} width={bar} height={onlineHeight} rounded className="fill-series-2" />}
                {index % labelEvery === (series.length - 1) % labelEvery && (
                  <text x={centre(index)} y={HEIGHT - 10} textAnchor="middle" className={isLast ? 'fill-ink text-[11px] font-semibold' : 'num fill-muted text-[11px]'}>
                    {isLast ? 'النهارده' : index === 0 || new Date(day.date).getDate() === 1 ? dayLabel(day.date) : new Date(day.date).getDate()}
                  </text>
                )}
                {/* The hit area is the whole day's column, not just the ink. */}
                <rect
                  x={centre(index) - band / 2}
                  y={MARGIN.top}
                  width={band}
                  height={plotHeight + MARGIN.bottom}
                  fill="transparent"
                  onMouseEnter={() => setHover(index)}
                  onMouseLeave={() => setHover((current) => (current === index ? null : current))}
                />
              </g>
            );
          })}
        </svg>
      )}

      {hovered && hover !== null && (
        <div
          className="pointer-events-none absolute top-2 z-10 w-44 rounded-lg border border-line bg-surface p-3 text-xs shadow-lift"
          style={{ left: Math.min(Math.max(centre(hover) - 88, 4), Math.max(4, width - 180)) }}
        >
          <p className="font-semibold text-ink">
            {weekdayLabel(hovered.date)} <span className="num font-normal text-muted">{dayLabel(hovered.date)}</span>
          </p>
          <dl className="mt-2 space-y-1.5">
            <TooltipRow swatch="bg-series-1" label="المحل" value={hovered.store} />
            <TooltipRow swatch="bg-series-2" label="الأونلاين" value={hovered.online} />
            <div className="flex justify-between border-t border-line pt-1.5 font-semibold text-ink">
              <dt>الإجمالي</dt>
              <dd className="num">{egp(hovered.store + hovered.online)}</dd>
            </div>
          </dl>
        </div>
      )}

      {/* The same numbers as a table, for screen readers. */}
      <table id={tableId} className="sr-only">
        <caption>المبيعات اليومية</caption>
        <thead>
          <tr>
            <th>اليوم</th>
            <th>المحل</th>
            <th>الأونلاين</th>
          </tr>
        </thead>
        <tbody>
          {series.map((day) => (
            <tr key={day.date}>
              <td>{dayLabel(day.date)}</td>
              <td>{day.store}</td>
              <td>{day.online}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A column with only its top corners rounded, so it sits flat on the baseline. */
function Column({ x, y, width, height, rounded, className }: { x: number; y: number; width: number; height: number; rounded: boolean; className: string }) {
  const radius = rounded ? Math.min(4, height, width / 2) : 0;
  const path = `M${x},${y + height} V${y + radius} Q${x},${y} ${x + radius},${y} H${x + width - radius} Q${x + width},${y} ${x + width},${y + radius} V${y + height} Z`;
  return <path d={path} className={className} />;
}

function TooltipRow({ swatch, label, value }: { swatch: string; label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3 text-body">
      <dt className="flex items-center gap-1.5">
        <span className={`size-2 rounded-sm ${swatch}`} aria-hidden />
        {label}
      </dt>
      <dd className="num">{egp(value)}</dd>
    </div>
  );
}

export function ChartLegend() {
  return (
    <ul className="flex items-center gap-4 text-xs text-muted">
      <li className="flex items-center gap-1.5">
        <span className="size-2 rounded-sm bg-series-1" aria-hidden />
        المحل
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2 rounded-sm bg-series-2" aria-hidden />
        الأونلاين
      </li>
    </ul>
  );
}

/** A pale trend under a headline number: line with a fading fill. Oldest value at the right. */
export function Sparkline({ values, width = 96, height = 34, className }: { values: number[]; width?: number; height?: number; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  if (values.length < 2) return <svg width={width} height={height} className={className} aria-hidden />;
  const max = Math.max(...values) || 1;
  const points = values.map((value, index) => [width - (index / (values.length - 1)) * width, height - 3 - (value / max) * (height - 6)] as const);
  const line = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} className={`overflow-visible ${className ?? ''}`} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-chart)" stopOpacity={0.28} />
          <stop offset="1" stopColor="var(--color-chart)" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line} L0 ${height} L${width} ${height}Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" className="stroke-denim" />
    </svg>
  );
}

/** A share of a whole as a ring. */
export function Ring({ value, size = 42 }: { value: number; size?: number }) {
  const radius = 16;
  const length = 2 * Math.PI * radius;
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" className="-rotate-90" aria-hidden>
      <circle cx="21" cy="21" r={radius} fill="none" strokeWidth="5" className="stroke-hover" />
      <circle cx="21" cy="21" r={radius} fill="none" strokeWidth="5" strokeLinecap="round" strokeDasharray={length} strokeDashoffset={length * (1 - Math.min(1, Math.max(0, value)))} className="stroke-denim transition-[stroke-dashoffset] duration-700" />
    </svg>
  );
}

const AREA_HEIGHT = 264;
const PAD = { axis: 46, far: 16, top: 18, bottom: 28 };

interface AreaChartProps {
  /** Values for the period, oldest first. */
  current: number[];
  /** Same length, the period before; drawn dashed when given. */
  previous: number[] | null;
  dates: string[];
  format: (value: number) => string;
  /** Changing it replays the draw-in. */
  replayKey: string;
}

/**
 * The period as a smooth line over a fading fill, with the previous period dashed behind it
 * and a crosshair that reads out both. Time runs right to left; today is at the far end.
 */
export function AreaChart({ current, previous, dates, format, replayKey }: AreaChartProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState(-1);
  const gradient = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tableId = useId();

  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const count = current.length;
  const innerWidth = Math.max(10, width - PAD.axis - PAD.far);
  const innerHeight = AREA_HEIGHT - PAD.top - PAD.bottom;
  const rawMax = Math.max(1, ...current, ...(previous ?? []));
  const magnitude = 10 ** Math.floor(Math.log10(rawMax));
  const max = Math.ceil(rawMax / (magnitude / 2)) * (magnitude / 2);
  // Index 0 (oldest) sits beside the axis on the right; the last point is at the left edge.
  const x = (index: number) => width - PAD.axis - (count === 1 ? innerWidth / 2 : (index / (count - 1)) * innerWidth);
  const y = (value: number) => PAD.top + innerHeight - (value / max) * innerHeight;
  const smooth = (values: number[]) => {
    const points = values.map((value, index) => [x(index), y(value)]);
    let path = `M${points[0][0]},${points[0][1]}`;
    for (let index = 1; index < points.length; index++) {
      const [x0, y0] = points[index - 1];
      const [x1, y1] = points[index];
      const mid = (x0 + x1) / 2;
      path += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
    }
    return path;
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((share) => share * max);
  const xTickCount = Math.min(width < 520 ? 3 : 6, count);
  const short = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k` : value.toFixed(0));
  const baseline = PAD.top + innerHeight;

  return (
    <div ref={frame} className="relative" style={{ height: AREA_HEIGHT }}>
      {width > 0 && count > 0 && (
        <svg
          width={width}
          height={AREA_HEIGHT}
          role="img"
          aria-describedby={tableId}
          className="block touch-none select-none"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const fromRight = box.right - event.clientX - PAD.axis;
            setHover(Math.max(0, Math.min(count - 1, Math.round((fromRight / innerWidth) * (count - 1)))));
          }}
          onPointerLeave={() => setHover(-1)}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--color-chart)" stopOpacity={0.3} />
              <stop offset="1" stopColor="var(--color-chart)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {ticks.map((tick, index) => (
            <g key={tick}>
              <line x1={PAD.far} x2={width - PAD.axis} y1={y(tick)} y2={y(tick)} stroke="rgb(0 0 0 / 0.06)" strokeDasharray={index ? '2 4' : undefined} />
              <text x={width - PAD.axis + 8} y={y(tick) + 3.5} textAnchor="start" direction="ltr" fontSize="10.5" className="num fill-faint">
                {short(tick)}
              </text>
            </g>
          ))}
          {Array.from({ length: xTickCount }, (_, tick) => {
            const index = Math.round((tick / Math.max(1, xTickCount - 1)) * (count - 1));
            return (
              <text key={tick} x={x(index)} y={AREA_HEIGHT - 8} textAnchor={tick === 0 ? 'end' : tick === xTickCount - 1 ? 'start' : 'middle'} fontSize="10.5" className="num fill-faint">
                {index === count - 1 ? 'النهارده' : dayLabel(dates[index])}
              </text>
            );
          })}
          <g key={replayKey}>
            {previous && <path d={smooth(previous)} fill="none" strokeWidth={1.5} strokeDasharray="4 4" className="stroke-faint" />}
            <path d={`${smooth(current)} L${x(count - 1)},${baseline} L${x(0)},${baseline}Z`} fill={`url(#${gradient})`} className="animate-settle" />
            <path d={smooth(current)} fill="none" strokeWidth={2.2} strokeLinecap="round" pathLength={1} className="animate-draw stroke-denim" />
            <circle cx={x(count - 1)} cy={y(current[count - 1])} r={4} className="fill-denim" />
            <circle cx={x(count - 1)} cy={y(current[count - 1])} r={4} className="animate-ping-soft fill-denim" style={{ transformOrigin: `${x(count - 1)}px ${y(current[count - 1])}px` }} />
          </g>
          {hover >= 0 && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={baseline} className="stroke-line-strong" />
              {previous && <circle cx={x(hover)} cy={y(previous[hover])} r={3.5} strokeWidth={2} className="fill-surface stroke-faint" />}
              <circle cx={x(hover)} cy={y(current[hover])} r={5} strokeWidth={2.5} className="fill-surface stroke-denim" />
            </g>
          )}
        </svg>
      )}

      {hover >= 0 && width > 0 && (
        <div
          className="pointer-events-none absolute top-3 z-10 w-[188px] rounded-[10px] border border-line-strong bg-surface p-2.5 text-[12px] shadow-[0_12px_30px_-10px_rgb(0_0_0/0.35)]"
          style={{ left: x(hover) > 210 ? x(hover) - 200 : x(hover) + 12 }}
        >
          <p className="text-[11px] text-faint">
            {weekdayLabel(dates[hover])} <span className="num">{dayLabel(dates[hover])}</span>
          </p>
          <p className="mt-1 flex items-baseline justify-between gap-3">
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-chart" aria-hidden />
              الفترة دي
            </span>
            <span className="num font-semibold">{format(current[hover])}</span>
          </p>
          {previous && (
            <>
              <p className="mt-0.5 flex items-baseline justify-between gap-3 text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="h-0.5 w-2 bg-faint" aria-hidden />
                  الفترة السابقة
                </span>
                <span className="num">{format(previous[hover])}</span>
              </p>
              {previous[hover] > 0 && (
                <p className={`num mt-1 text-[11px] font-medium ${current[hover] >= previous[hover] ? 'text-ok' : 'text-selvedge'}`} dir="ltr">
                  {current[hover] >= previous[hover] ? '▲' : '▼'} {Math.abs(Math.round(((current[hover] - previous[hover]) / previous[hover]) * 100))}%
                </p>
              )}
            </>
          )}
        </div>
      )}

      <table id={tableId} className="sr-only">
        <caption>القيم اليومية</caption>
        <tbody>
          {dates.map((date, index) => (
            <tr key={date}>
              <th scope="row">{dayLabel(date)}</th>
              <td>{current[index]}</td>
              {previous && <td>{previous[index]}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const seriesFill = ['var(--color-series-1)', 'var(--color-series-2)', 'var(--color-series-3)', 'var(--color-series-4)'];
export const seriesColor = (index: number) => seriesFill[index % seriesFill.length];

/** Shares of a total as a ring with the total in the middle. Segments are separated by a surface gap. */
export function Donut({ values, label, total }: { values: number[]; label: string; total: string }) {
  const radius = 44;
  const length = 2 * Math.PI * radius;
  const sum = values.reduce((all, value) => all + value, 0) || 1;
  let offset = 0;
  return (
    <div className="relative size-[132px] shrink-0">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r={radius} fill="none" strokeWidth="14" className="stroke-hover" />
        {values.map((value, index) => {
          const share = value / sum;
          const dash = Math.max(0, share * length - 3);
          const segment = <circle key={index} cx="60" cy="60" r={radius} fill="none" strokeWidth="14" strokeLinecap="butt" stroke={seriesColor(index)} strokeDasharray={`${dash} ${length - dash}`} strokeDashoffset={-offset * length} />;
          offset += share;
          return segment;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num text-[15px] font-semibold text-ink">{total}</span>
        <span className="text-[10.5px] text-faint">{label}</span>
      </div>
    </div>
  );
}

const weekdays = [6, 0, 1, 2, 3, 4, 5]; // Saturday first, as the working week runs.
const weekdayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export const hourLabel = (hour: number) => `${hour % 12 || 12}${hour < 12 ? 'ص' : 'م'}`;

/** When the shop is busy: weekdays down, hours across, darker where more invoices were rung up. */
export function BusyHours({ heat }: { heat: number[][] }) {
  const active = heat.flatMap((row) => row.map((value, hour) => (value > 0 ? hour : -1))).filter((hour) => hour >= 0);
  const first = Math.min(10, ...active);
  const last = Math.max(22, ...active);
  const hours = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  const max = Math.max(1, ...heat.flat());
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-[3px]" aria-label="عدد الفواتير حسب اليوم والساعة">
        <tbody>
          {weekdays.map((weekday) => (
            <tr key={weekday}>
              <th scope="row" className="pe-1.5 text-start text-[10.5px] font-normal whitespace-nowrap text-faint">{weekdayNames[weekday]}</th>
              {hours.map((hour) => {
                const value = heat[weekday][hour];
                return (
                  <td key={hour} title={`${weekdayNames[weekday]} ${hourLabel(hour)}: ${value} فاتورة`} className="h-[15px] min-w-[13px] rounded-[3px]" style={{ background: value ? `color-mix(in srgb, var(--color-chart) ${Math.round(18 + (value / max) * 82)}%, transparent)` : 'var(--color-hover)' }}>
                    <span className="sr-only">{value}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td />
            {hours.map((hour, index) => (
              <td key={hour} className="num pt-0.5 text-center text-[9.5px] text-faint">
                {index % 3 === 0 ? hourLabel(hour) : ''}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export interface MonthPoint {
  label: string;
  value: number;
}

const BAR_HEIGHT = 230;
const BAR_PAD = { axis: 42, top: 34, bottom: 30 };

/**
 * Capsule bars: past periods hatched in grey, the highlighted one filled in blue with
 * its value in a callout. Hovering any bar moves the highlight. Oldest at the right (RTL).
 */
export function CapsuleBars({ points, highlight, format }: { points: MonthPoint[]; highlight: number; format: (value: number) => string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const pattern = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tableId = useId();

  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const shown = hover ?? highlight;
  const max = niceCeiling(Math.max(1, ...points.map((point) => point.value)));
  const plotWidth = Math.max(0, width - BAR_PAD.axis);
  const plotHeight = BAR_HEIGHT - BAR_PAD.top - BAR_PAD.bottom;
  const band = points.length ? plotWidth / points.length : 0;
  const bar = Math.min(38, band * 0.62);
  const x = (index: number) => width - BAR_PAD.axis - (index + 0.5) * band;
  const y = (value: number) => BAR_PAD.top + plotHeight - (value / max) * plotHeight;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((share) => share * max);
  const short = (value: number) => (value >= 1000 ? `${num(Math.round(value / 100) / 10)}k` : num(value));

  return (
    <div ref={frame} className="relative" style={{ height: BAR_HEIGHT }}>
      {width > 0 && (
        <svg width={width} height={BAR_HEIGHT} role="img" aria-describedby={tableId} className="block select-none">
          <defs>
            <pattern id={`${pattern}-hatch`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="7" height="7" fill="#f1f3f7" />
              <line x1="0" y1="0" x2="0" y2="7" stroke="#e3e7ee" strokeWidth="3" />
            </pattern>
            <linearGradient id={`${pattern}-blue`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--color-chart)" />
              <stop offset="1" stopColor="#a9c9ff" stopOpacity="0.55" />
            </linearGradient>
          </defs>
          {ticks.map((tick, index) => (
            <g key={tick}>
              <line x1={0} x2={width - BAR_PAD.axis} y1={y(tick)} y2={y(tick)} stroke="#e3e7ee" strokeDasharray={index ? '4 5' : undefined} />
              <text x={width - BAR_PAD.axis + 10} y={y(tick) + 4} textAnchor="start" direction="ltr" fontSize="12" className="num fill-muted">
                {short(tick)}
              </text>
            </g>
          ))}
          {points.map((point, index) => {
            const top = y(point.value);
            const height = Math.max(bar, BAR_PAD.top + plotHeight - top);
            const active = index === shown;
            return (
              <g key={point.label + index} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}>
                {!active && <rect x={x(index) - bar / 2} y={BAR_PAD.top + plotHeight - height} width={bar} height={height} rx={bar / 2} fill={`url(#${pattern}-hatch)`} />}
                {active && <rect x={x(index) - bar / 2} y={BAR_PAD.top + plotHeight - height} width={bar} height={height} rx={bar / 2} fill={`url(#${pattern}-blue)`} />}
                {active && <circle cx={x(index)} cy={BAR_PAD.top + plotHeight - height + 6} r={6} fill="#fff" stroke="var(--color-chart)" strokeWidth={3} />}
                <text x={x(index)} y={BAR_HEIGHT - 8} textAnchor="middle" fontSize="12.5" className={active ? 'fill-ink font-medium' : 'fill-muted'}>
                  {point.label}
                </text>
                <rect x={x(index) - band / 2} y={0} width={band} height={BAR_HEIGHT} fill="transparent" />
              </g>
            );
          })}
        </svg>
      )}
      {width > 0 && points[shown] && (
        <div
          className="num pointer-events-none absolute rounded-[8px] bg-chart px-2 py-0.5 text-[12px] font-medium whitespace-nowrap text-white shadow-[0_4px_12px_-4px_rgb(143_97_31/0.55)]"
          style={{
            left: x(shown),
            top: Math.max(0, BAR_PAD.top + plotHeight - Math.max(bar, BAR_PAD.top + plotHeight - y(points[shown].value)) - 34),
            transform: 'translateX(-50%)',
          }}
        >
          {format(points[shown].value)}
        </div>
      )}
      <table id={tableId} className="sr-only">
        <tbody>
          {points.map((point, index) => (
            <tr key={point.label + index}>
              <th scope="row">{point.label}</th>
              <td>{point.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Progress towards a goal as an arc of rounded segments, filled from the start of the
 * reading direction and fading as it goes; the share sits in the middle.
 */
export function SegmentGauge({ value, label }: { value: number; label: string }) {
  const segments = 13;
  const width = 300;
  const height = 168;
  const cx = width / 2;
  const cy = 150;
  const radius = 112;
  const filled = Math.round(Math.min(1, Math.max(0, value)) * segments);
  return (
    <div className="relative mx-auto w-full max-w-[300px]">
      <svg viewBox={`0 0 ${width} ${height}`} className="block w-full" aria-hidden>
        {Array.from({ length: segments }, (_, index) => {
          // RTL: the arc fills from the right end towards the left.
          const theta = (index / (segments - 1)) * Math.PI;
          const px = cx + radius * Math.cos(theta);
          const py = cy - radius * Math.sin(theta);
          const on = index < filled;
          const fade = on ? 1 - (index / Math.max(1, filled)) * 0.55 : 1;
          return (
            <rect
              key={index}
              x={px - 13}
              y={py - 24}
              width={26}
              height={48}
              rx={10}
              transform={`rotate(${90 - (theta * 180) / Math.PI} ${px} ${py})`}
              fill={on ? 'var(--color-chart)' : '#e8ecf3'}
              opacity={on ? fade : 1}
            />
          );
        })}
      </svg>
      <div className="absolute inset-x-0 bottom-1 text-center">
        <p dir="ltr" className="num text-[34px] leading-10 font-semibold text-ink">{(Math.min(9.999, value) * 100).toFixed(1)}%</p>
        <p className="text-[12px] text-muted">{label}</p>
      </div>
    </div>
  );
}
