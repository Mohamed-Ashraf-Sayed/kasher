'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels, saleNumber, sum } from '@/lib/format';
import type { ReturnSettings, Sale } from '@/lib/types';
import { useCan } from '@/components/shell';
import { Button, Input, Modal, useAction } from '@/components/ui';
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

/** One invoice: its pieces, and taking some of them back for money or for other pieces. */
export function SaleModal({ sale, onClose, onChanged }: { sale: Sale; onClose: () => void; onChanged: () => void }) {
  const { busy, run } = useAction();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
  // A discounted invoice refunds what was actually paid for each piece.
  const paidRatio = Number(sale.subtotal) > 0 ? (Number(sale.subtotal) - Number(sale.discount)) / Number(sale.subtotal) : 1;
  const [exchanging, setExchanging] = useState(false);
  const { data: terms } = useSWR<ReturnSettings>('/settings/returns', fetcher);
  const unlimited = useCan('unlimited');
  const age = Math.floor((Date.now() - new Date(sale.createdAt).getTime()) / 86_400_000);
  const blocks = returnBlocks(sale, terms, items.map((entry) => entry.itemId), unlimited);
  const refund =
    Math.round(sum(items, (entry) => entry.quantity * Number(sale.items.find((item) => item.id === entry.itemId)?.unitPrice ?? 0)) * paidRatio * 100) / 100;

  async function returnItems() {
    if (await run(() => api(`/sales/${sale.id}/return`, { body: { items } }), 'رجعت القطع للمخزون')) {
      setQuantities({});
      onChanged();
    }
  }

  if (exchanging) {
    return (
      <ExchangeModal
        credit={refund}
        defaultMethod={sale.paymentMethod}
        submit={(newItems, method) => api(`/sales/${sale.id}/exchange`, { body: { returns: items, items: newItems, paymentMethod: method } })}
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
          <Button busy={busy} disabled={items.length === 0 || Boolean(blocks.refund)} onClick={returnItems}>
            {refund > 0 ? `مرتجع — ردّ ${egp(refund)}` : 'مرتجع بفلوس'}
          </Button>
          <Button variant="primary" disabled={items.length === 0 || Boolean(blocks.exchange)} onClick={() => setExchanging(true)}>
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
      <p className="mb-1 text-sm text-muted">حدّد عدد القطع اللي راجعة، وبعدها اختار مرتجع أو استبدال.</p>
      <ul className="divide-y divide-line">
        {sale.items.map((item) => {
          const max = item.quantity - item.returnedQty;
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
                <label className="flex items-center gap-2 text-sm text-muted">
                  راجع
                  <Input
                    type="number"
                    min={0}
                    max={max}
                    dir="ltr"
                    value={quantities[item.id] ?? 0}
                    onChange={(event) => setQuantities({ ...quantities, [item.id]: Math.min(max, Math.max(0, Number(event.target.value) || 0)) })}
                    className="w-16 text-center"
                  />
                </label>
              )}
            </li>
          );
        })}
      </ul>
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
