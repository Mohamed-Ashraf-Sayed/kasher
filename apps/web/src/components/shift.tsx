'use client';

import { printRoll } from '@/lib/printer';
import { useState } from 'react';
import { Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels } from '@/lib/format';
import type { PaymentMethod } from '@/lib/types';
import { Button, Field, Input, Modal, cx, useAction } from './ui';

export interface ShiftSummary {
  id: string;
  seq: number;
  cashier: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  sales: { count: number; total: number; byMethod: Record<PaymentMethod, number> };
  refunds: { count: number; total: number; cash: number; byMethod?: Record<PaymentMethod, number> };
  /** Piece-for-piece swaps in the shift, and the value handed back that paid for them. */
  exchanges?: { count: number; value: number };
  /** Money customers paid on their accounts, and deposits on holds, at this till. */
  collections?: { count: number; total: number; cash: number };
  cashIn: number;
  cashOut: number;
  movements: { id: string; amount: number; reason: string; createdAt: string }[];
  /** Hidden from cashiers while the shift is open: they count the drawer blind. */
  expectedCash: number | null;
  countedCash: number | null;
  note: string | null;
}

/** Refunds by these methods never leave the drawer; they are listed so the close shows where the money went. */
const OUTSIDE_DRAWER: PaymentMethod[] = ['INSTAPAY', 'WALLET', 'CARD', 'CREDIT'];

export const shiftNumber = (seq: number) => `S-${String(seq).padStart(4, '0')}`;

/** Difference between what was counted and what should be there, in words. */
export function CashDifference({ expected, counted, className }: { expected: number; counted: number; className?: string }) {
  const difference = Math.round((counted - expected) * 100) / 100;
  if (difference === 0) return <span className={cx('text-ok', className)}>مظبوط</span>;
  return (
    <span className={cx(difference < 0 ? 'text-selvedge' : 'text-warn', className)}>
      {difference < 0 ? 'عجز' : 'زيادة'} <span className="num">{egp(Math.abs(difference))}</span>
    </span>
  );
}

export function OpenShiftForm({ onOpened, compact }: { onOpened: () => void; compact?: boolean }) {
  const { busy, run } = useAction();
  const [openingCash, setOpeningCash] = useState('');

  async function open() {
    if (await run(() => api('/shifts/open', { body: { openingCash: Number(openingCash) || 0 } }), 'اتفتحت الوردية')) onOpened();
  }

  return (
    <div className={cx(!compact && 'max-w-sm')}>
      <p className="font-display text-lg font-semibold">مفيش وردية مفتوحة</p>
      <p className="mt-1 text-sm text-muted">عدّ الفلوس اللي في الدرج واكتبها عشان تبدأ تبيع.</p>
      <div className="mt-3 flex items-end gap-2">
        <div className="flex-1">
          <Field label="الفلوس اللي في الدرج دلوقتي">
            <Input
              type="number"
              min={0}
              dir="ltr"
              placeholder="0"
              value={openingCash}
              onChange={(event) => setOpeningCash(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && open()}
            />
          </Field>
        </div>
        <Button variant="primary" busy={busy} onClick={open}>
          افتح الوردية
        </Button>
      </div>
    </div>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cx('flex justify-between gap-4', strong && 'font-display text-lg font-semibold', muted && 'text-muted')}>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

/** The closing slip of a shift. Prints on the receipt printer. */
export function ShiftReportModal({ shift, onClose }: { shift: ShiftSummary; onClose: () => void }) {
  const otherMethods = (Object.entries(shift.sales.byMethod) as [PaymentMethod, number][]).filter(([method, total]) => method !== 'CASH' && total > 0);
  return (
    <Modal
      title={`تقفيل وردية ${shift.cashier}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={() => printRoll()}>
            <Printer className="size-4" aria-hidden />
            اطبع التقفيل
          </Button>
          <Button variant="primary" onClick={onClose}>
            تمام
          </Button>
        </>
      }
    >
      <div id="receipt" className="mx-auto max-w-xs bg-canvas px-5 pt-5 text-sm shadow-lift">
      {/* On a roll the browser's own margins cost 2 cm of an 8 cm paper and cut the side off; none also drops its header and footer lines. */}
      <style>{'@page { margin: 0; }'}</style>
        <p dir="ltr" className="text-center font-display text-2xl font-bold tracking-[0.1em]">FERO STORE</p>
        <p className="text-center font-semibold">فيرو ستور</p>
        <p className="mt-1 text-center text-muted">
          تقفيل وردية <span dir="ltr" className="num">{shiftNumber(shift.seq)}</span> — {shift.cashier}
        </p>
        <p className="num text-center text-xs text-muted">
          {formatDateTime(shift.openedAt)}
          {shift.closedAt && ` ← ${formatDateTime(shift.closedAt)}`}
        </p>
        <dl className="mt-4 space-y-1 border-y border-dashed border-ink/30 py-3">
          <Row label="رصيد أول الوردية" value={num(shift.openingCash)} />
          <Row label={`مبيعات كاش`} value={`+ ${num(shift.sales.byMethod.CASH)}`} />
          {(shift.collections?.cash ?? 0) !== 0 && <Row label="تحصيل وعربون كاش" value={`${shift.collections!.cash > 0 ? '+' : '−'} ${num(Math.abs(shift.collections!.cash))}`} />}
          {shift.refunds.cash > 0 && <Row label="مرتجعات كاش" value={`− ${num(shift.refunds.cash)}`} />}
          {shift.cashIn > 0 && <Row label="إيداع في الدرج" value={`+ ${num(shift.cashIn)}`} />}
          {shift.cashOut > 0 && <Row label="مصروف من الدرج" value={`− ${num(shift.cashOut)}`} />}
        </dl>
        {((shift.exchanges?.count ?? 0) > 0 || OUTSIDE_DRAWER.some((method) => (shift.refunds.byMethod?.[method] ?? 0) > 0)) && (
          <dl className="space-y-1 border-b border-dashed border-ink/30 py-3">
            {(shift.exchanges?.count ?? 0) > 0 && <Row label={`استبدال (${num(shift.exchanges!.count)} فاتورة)`} value={num(shift.exchanges!.value)} />}
            {OUTSIDE_DRAWER.filter((method) => (shift.refunds.byMethod?.[method] ?? 0) > 0).map((method) => (
              <Row key={method} label={`مرتجع ${paymentLabels[method]} (خارج الدرج)`} value={`− ${num(shift.refunds.byMethod![method])}`} />
            ))}
          </dl>
        )}
        {shift.expectedCash !== null && (
          <dl className="space-y-1 py-3">
            <Row label="المفروض في الدرج" value={egp(shift.expectedCash)} />
            {shift.countedCash !== null && (
              <>
                <Row label="المعدود فعلاً" value={egp(shift.countedCash)} strong />
                <div className="flex justify-between gap-4 font-medium">
                  <dt>الفرق</dt>
                  <dd>
                    <CashDifference expected={shift.expectedCash} counted={shift.countedCash} />
                  </dd>
                </div>
              </>
            )}
          </dl>
        )}
        <dl className="space-y-1 border-t border-dashed border-ink/30 py-3">
          <Row label={`${num(shift.sales.count)} فاتورة`} value={egp(shift.sales.total)} />
          {otherMethods.map(([method, total]) => (
            <Row key={method} label={paymentLabels[method]} value={num(total)} muted />
          ))}
        </dl>
        {shift.note && <p className="pb-3 text-xs text-muted">ملاحظة: {shift.note}</p>}
        <div className="receipt-edge -mx-5" aria-hidden />
      </div>
    </Modal>
  );
}
