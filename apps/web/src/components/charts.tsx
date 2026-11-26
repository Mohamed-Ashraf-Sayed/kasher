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

/** A week at a glance beside a headline number. Oldest at the right, like the main chart. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const width = 96;
  const height = 32;
  const max = Math.max(...values, 1);
  const points = values.map((value, index) => {
    const x = width - 3 - (index / Math.max(1, values.length - 1)) * (width - 6);
    return [x, height - 3 - (value / max) * (height - 8)] as const;
  });
  const line = points.map(([x, yValue], index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${yValue.toFixed(1)}`).join(' ');
  const [lastX, lastY] = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={className} aria-hidden>
      <path d={`${line} L${lastX},${height} L${points[0][0]},${height} Z`} className="fill-denim/[0.08]" />
      <path d={line} fill="none" className="stroke-denim" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r={3} className="fill-denim stroke-surface" strokeWidth={2} />
    </svg>
  );
}
