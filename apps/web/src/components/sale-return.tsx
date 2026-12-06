'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels, saleNumber, sum } from '@/lib/format';
import type { ReturnSettings, Sale } from '@/lib/types';
import { useCan } from '@/components/shell';
import { Minus, Plus } from 'lucide-react';
import { Button, Input, Modal, Select, useAction } from '@/components/ui';
import { ExchangeModal } from '@/components/exchange';

/** Why this invoice cannot be refunded or exchanged under the shop's terms; empty when it can. */
export function returnBlocks(sale: Sale, terms: ReturnSettings | undefined, picked: string[], unlimited: boolean) {
  if (!terms || unlimited) return { refund: '', exchange: '' };
  const age = Math.floor((Date.now() - new Date(sale.createdAt).getTime()) / 86_400_000);
  const discounted =
    !terms.discountedReturnable &&
    sale.items.some((item) => picked.includes(item.id) && (Number(sale.discount) > 0 || item.listPrice !== null))
      ? 'قطع الخصم مش بترجع'
      : '';
  return {
    refund: !terms.refundAllowed ? 'المحل مش بيرجّع فلوس، استبدال بس' : age > terms.refundDays ? `استرجاع الفلوس خلال ${num(terms.refundDays)} يوم بس` : discounted,
    exchange: age > terms.exchangeDays ? (terms.exchangeDays > 0 ? `الاستبدال خلال ${num(terms.exchangeDays)} يوم بس` : 'المحل مش بيستبدل') : discounted,
  };
}

const REASONS = ['المقاس غير مناسب', 'عيب في القطعة', 'اللون مختلف عن المطلوب', 'العميل غيّر رأيه', 'سبب آخر'];

/** One invoice: its pieces, and taking some of them back for money or for other pieces. */
export function SaleModal({ sale, onClose, onChanged }: { sale: Sale; onClose: () => void; onChanged: () => void }) {
  const { busy, run } = useAction();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
  // A discounted invoice refunds what was actually paid for each piece.
  const paidRatio = Number(sale.subtotal) > 0 ? (Number(sale.subtotal) - Number(sale.discount)) / Number(sale.subtotal) : 1;
  const [exchanging, setExchanging] = useState(false);
  const [reasonKind, setReasonKind] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const reason = (reasonKind === 'سبب آخر' ? reasonNote : [reasonKind, reasonNote.trim()].filter(Boolean).join(' — ')).trim();
  const pieces = sum(Object.values(quantities), (quantity) => quantity);
  const ready = pieces > 0 && reason.length >= 2;
  const { data: terms } = useSWR<ReturnSettings>('/settings/returns', fetcher);
  const unlimited = useCan('unlimited');
  const age = Math.floor((Date.now() - new Date(sale.createdAt).getTime()) / 86_400_000);
  const blocks = returnBlocks(sale, terms, items.map((entry) => entry.itemId), unlimited);
  const refund =
    Math.round(sum(items, (entry) => entry.quantity * Number(sale.items.find((item) => item.id === entry.itemId)?.unitPrice ?? 0)) * paidRatio * 100) / 100;

  const setPicked = (id: string, quantity: number) => setQuantities({ ...quantities, [id]: quantity });

  async function returnItems() {
    if (await run(() => api(`/sales/${sale.id}/return`, { body: { items, reason } }), `رجعت ${num(pieces)} قطعة للمخزون واتخصم ${egp(refund)} من ${sale.paymentMethod === 'CASH' ? 'الدرج' : paymentLabels[sale.paymentMethod]}`)) {
      setQuantities({});
      setReasonKind('');
      setReasonNote('');
      onChanged();
    }
  }

  if (exchanging) {
    return (
      <ExchangeModal
        credit={refund}
        defaultMethod={sale.paymentMethod}
        submit={(newItems, method) => api(`/sales/${sale.id}/exchange`, { body: { returns: items, items: newItems, paymentMethod: method, reason } })}
        onClose={() => setExchanging(false)}
        onDone={() => {
          setExchanging(false);
          setQuantities({});
          onChanged();
          onClose();
        }}
      />
    );
  }

  return (
    <Modal
      title={`فاتورة ${saleNumber(sale.seq)}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إغلاق</Button>
          <Button busy={busy} disabled={!ready || Boolean(blocks.refund)} onClick={returnItems}>
            {refund > 0 ? `مرتجع — ردّ ${egp(refund)}` : 'مرتجع بفلوس'}
          </Button>
          <Button variant="primary" disabled={!ready || Boolean(blocks.exchange)} onClick={() => setExchanging(true)}>
            استبدال بقطعة تانية
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        {formatDateTime(sale.createdAt)} — {sale.cashier.name} — {paymentLabels[sale.paymentMethod]}
      </p>
      {Number(sale.exchangeCredit) > 0 && <p className="mb-2 text-sm text-muted">فاتورة استبدال — رصيد المرتجع <span className="num">{egp(sale.exchangeCredit)}</span></p>}
      {terms && (
        <div className="mb-3 rounded-tag border border-line bg-subtle px-3 py-2.5 text-sm">
          <p className="font-semibold text-ink">
            شروط المحل: استبدال خلال <span className="num">{num(terms.exchangeDays)}</span> يوم
            {terms.refundAllowed ? <>، واسترجاع الفلوس خلال <span className="num">{num(terms.refundDays)}</span> يوم</> : '، من غير استرجاع فلوس'}
            {!terms.discountedReturnable && '، وقطع الخصم مش بترجع'}
          </p>
          <p className="mt-0.5 text-muted">
            الفاتورة دي بقالها <span className="num">{num(age)}</span> يوم
            {unlimited && (age > terms.exchangeDays || age > terms.refundDays || !terms.refundAllowed) && ' — حسابك يقدر يعدّي الشروط'}
          </p>
          {(blocks.refund || blocks.exchange) && (
            <p className="mt-1 font-medium text-selvedge">
              {[blocks.refund && `مرتجع الفلوس: ${blocks.refund}`, blocks.exchange && blocks.exchange !== blocks.refund && `الاستبدال: ${blocks.exchange}`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      )}
      <p className="mb-1 text-sm text-muted">اختار القطع اللي راجعة بس، والباقي يفضل في الفاتورة زي ما هو.</p>
      <ul className="divide-y divide-line">
        {sale.items.map((item) => {
          const max = item.quantity - item.returnedQty;
          const picked = quantities[item.id] ?? 0;
          return (
            <li key={item.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.name}</p>
                <p className="text-sm text-muted">
                  {item.color} / <span className="num">{item.size}</span> × <span className="num">{item.quantity}</span>
                  {item.returnedQty > 0 && <span className="ms-2 text-warn">رجع {item.returnedQty}</span>}
                </p>
              </div>
              <span className="num w-20 text-end">
                {num(Number(item.unitPrice) * item.quantity)}
                {item.listPrice && <s className="block text-xs text-muted">{num(Number(item.listPrice) * item.quantity)}</s>}
              </span>
              {max > 0 && (
                <div className={`flex items-center gap-1 rounded-tag p-1 ${picked > 0 ? 'bg-denim/10 ring-1 ring-denim/30' : 'bg-subtle'}`}>
                  <button type="button" aria-label={`قلّل المرتجع من ${item.name}`} disabled={picked === 0} onClick={() => setPicked(item.id, picked - 1)} className="grid size-9 place-items-center rounded-tag bg-surface text-ink ring-1 ring-line disabled:opacity-40">
                    <Minus className="size-4" />
                  </button>
                  <span className="num w-14 text-center text-sm font-semibold" aria-label={`راجع من ${item.name}`}>
                    {num(picked)} <span className="font-normal text-muted">من {num(max)}</span>
                  </span>
                  <button type="button" aria-label={`رجّع قطعة من ${item.name}`} disabled={picked >= max} onClick={() => setPicked(item.id, picked + 1)} className="grid size-9 place-items-center rounded-tag bg-surface text-ink ring-1 ring-line disabled:opacity-40">
                    <Plus className="size-4" />
                  </button>
                </div>
              )}
              {max === 0 && <span className="text-sm text-muted">رجعت كلها</span>}
            </li>
          );
        })}
      </ul>
      {pieces > 0 && (
        <div className="mt-3 rounded-card bg-subtle p-3 ring-1 ring-line">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm font-medium">
              سبب الارتجاع
              <Select value={reasonKind} onChange={(event) => setReasonKind(event.target.value)} className="mt-1 w-full">
                <option value="">اختار السبب</option>
                {REASONS.map((entry) => (
                  <option key={entry}>{entry}</option>
                ))}
              </Select>
            </label>
            <label className="text-sm font-medium">
              {reasonKind === 'سبب آخر' ? 'اكتب السبب' : 'ملاحظة (اختياري)'}
              <Input value={reasonNote} maxLength={80} onChange={(event) => setReasonNote(event.target.value)} className="mt-1 w-full" />
            </label>
          </div>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">هيرجع للمخزون</dt>
              <dd className="num font-semibold">{num(pieces)} قطعة</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">هيتخصم من {sale.paymentMethod === 'CASH' ? 'درج الوردية' : paymentLabels[sale.paymentMethod]}</dt>
              <dd className="num font-semibold text-selvedge">− {egp(refund)}</dd>
            </div>
          </dl>
        </div>
      )}
      {sale.returns && sale.returns.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="mb-1 font-semibold">مرتجعات سابقة على الفاتورة</p>
          <ul className="space-y-1 text-muted">
            {sale.returns.map((entry) => (
              <li key={entry.id} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">
                  {formatDateTime(entry.createdAt)}
                  {entry.pieces > 0 && <> — <span className="num">{num(entry.pieces)}</span> قطعة</>}
                  {entry.reason && <> — {entry.reason}</>}
                </span>
                <span className="num shrink-0">{Number(entry.amount) > 0 ? `− ${egp(entry.amount)}` : 'استبدال'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="mt-3 space-y-1 border-t border-line pt-3">
        {Number(sale.discount) > 0 && (
          <div className="flex justify-between text-muted">
            <dt>خصم</dt>
            <dd className="num">− {egp(sale.discount)}</dd>
          </div>
        )}
        <div className="flex justify-between font-display text-lg font-semibold">
          <dt>الإجمالي</dt>
          <dd className="num">{egp(sale.total)}</dd>
        </div>
      </dl>
    </Modal>
  );
}
