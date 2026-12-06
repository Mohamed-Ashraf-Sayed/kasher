'use client';

import type { ReactNode } from 'react';
import { num } from '@/lib/format';
import { cx } from '@/components/ui';

export type LedgerGroup = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'COGS' | 'OPEX' | 'ADMIN';
export const groupLabels: Record<LedgerGroup, string> = {
  ASSET: 'أصول',
  LIABILITY: 'التزامات',
  EQUITY: 'حقوق ملكية',
  REVENUE: 'إيرادات',
  COGS: 'تكلفة المبيعات',
  OPEX: 'مصاريف تشغيلية',
  ADMIN: 'مصاريف عمومية وإدارية',
};

export interface ChartAccount {
  id: string;
  key: string;
  code: string;
  name: string;
  group: LedgerGroup;
  system: boolean;
  /** May a hand-written entry use it? Accounts that follow their own screens may not. */
  manual: boolean;
  balance: number;
}

export interface StatementRow {
  key: string;
  code: string;
  name: string;
  amount: number;
}

/** An amount as accountants write it: negatives in brackets. */
export const amount = (value: number) => (value < 0 ? `(${num(-value)})` : num(value));

/** A titled block of a statement: its rows, then a total line. */
export function StatementSection({ title, rows, total, totalLabel, onPick }: { title: string; rows: StatementRow[]; total: number; totalLabel: string; onPick?: (key: string) => void }) {
  return (
    <div>
      <h3 className="px-6 pt-4 pb-1 text-[13.5px] font-semibold text-muted">{title}</h3>
      {rows.length === 0 && <p className="px-6 py-1.5 text-[14px] text-faint">لا توجد حركة</p>}
      {rows.map((row) => (
        <button key={row.key} type="button" disabled={!onPick} onClick={() => onPick?.(row.key)} className="flex w-full items-center gap-3 px-6 py-1.5 text-start text-[14.5px] enabled:hover:bg-hover">
          <span className="num w-12 shrink-0 text-[13px] text-faint">{row.code}</span>
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className={cx('num font-medium', row.amount < 0 && 'text-selvedge')}>{amount(row.amount)}</span>
        </button>
      ))}
      <TotalLine label={totalLabel} value={total} />
    </div>
  );
}

export function TotalLine({ label, value, strong, children }: { label: string; value: number; strong?: boolean; children?: ReactNode }) {
  return (
    <div className={cx('mx-6 flex items-center justify-between border-t py-2', strong ? 'border-ink text-[16px] font-bold' : 'border-line-strong text-[14.5px] font-semibold')}>
      <span>{label}</span>
      <span className="flex items-center gap-2">
        {children}
        <span className={cx('num', value < 0 && 'text-selvedge')}>{amount(value)}</span>
      </span>
    </div>
  );
}

export interface MonthResult {
  month: string;
  revenue: number;
  expenses: number;
  net: number;
}

const monthName = (month: string) => new Intl.DateTimeFormat('ar-EG', { month: 'short' }).format(new Date(`${month}-01T12:00:00`));

/** Revenue against everything spent, month by month, with what was left written under each pair. */
export function MonthsChart({ months }: { months: MonthResult[] }) {
  const top = Math.max(1, ...months.flatMap((month) => [month.revenue, month.expenses]));
  return (
    <div>
      <div className="flex h-44 items-end gap-3" role="img" aria-label="الإيرادات والتكاليف في آخر ستة شهور">
        {months.map((month) => (
          <div key={month.month} className="flex h-full min-w-0 flex-1 items-end justify-center gap-1.5">
            <span className="w-1/3 max-w-7 rounded-t-[6px] bg-series-1" style={{ height: `${Math.max(1.5, (month.revenue / top) * 100)}%` }} title={`إيرادات ${num(month.revenue)}`} />
            <span className="w-1/3 max-w-7 rounded-t-[6px] bg-series-2" style={{ height: `${Math.max(1.5, (month.expenses / top) * 100)}%` }} title={`تكاليف ${num(month.expenses)}`} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-3 border-t border-line pt-2">
        {months.map((month) => (
          <div key={month.month} className="min-w-0 flex-1 text-center">
            <p className="text-[13px] text-muted">{monthName(month.month)}</p>
            <p className={cx('num truncate text-[13px] font-semibold', month.net < 0 ? 'text-selvedge' : month.net > 0 ? 'text-ok' : 'text-faint')}>{amount(month.net)}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px] bg-series-1" /> الإيرادات
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px] bg-series-2" /> التكاليف والمصاريف
        </span>
        <span>الرقم تحت كل شهر صافي الربح</span>
      </div>
    </div>
  );
}

/** Parts of a whole as one bar with a legend, for a handful of categories. */
export function ShareBar({ parts }: { parts: { label: string; value: number }[] }) {
  const colors = ['bg-series-1', 'bg-series-3', 'bg-series-4', 'bg-series-2', 'bg-camel-bright'];
  const shown = parts.filter((part) => part.value > 0);
  const total = shown.reduce((sum, part) => sum + part.value, 0) || 1;
  return (
    <div>
      <div className="flex h-4 gap-0.5 overflow-hidden rounded-full bg-hover">
        {shown.map((part, index) => (
          <span key={part.label} className={colors[index % colors.length]} style={{ width: `${(part.value / total) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-3 space-y-1.5 text-[14px]">
        {shown.map((part, index) => (
          <li key={part.label} className="flex items-center gap-2">
            <span className={cx('size-2.5 shrink-0 rounded-[3px]', colors[index % colors.length])} />
            <span className="min-w-0 flex-1 truncate">{part.label}</span>
            <span className="num font-medium">{num(part.value)}</span>
            <span className="num w-11 text-end text-[13px] text-muted">{Math.round((part.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
