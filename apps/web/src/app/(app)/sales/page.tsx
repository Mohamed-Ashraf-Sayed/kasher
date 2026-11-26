'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Search } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels, saleNumber, sum } from '@/lib/format';
import type { Sale } from '@/lib/types';
import { Badge, Button, Empty, Input, Loading, Modal, PageHeader, Panel, useAction } from '@/components/ui';
import { ExchangeModal } from '@/components/exchange';

export default function SalesPage() {
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: sales, mutate } = useSWR<Sale[]>(`/sales?q=${encodeURIComponent(query.trim())}`, fetcher, { keepPreviousData: true });
  const open = sales?.find((sale) => sale.id === openId);

  return (
    <div className="mx-auto max-w-5xl px-4 pb-6 pt-2 lg:px-0">
      <PageHeader title="الفواتير" description="فواتير المحل. افتح أي فاتورة عشان تسجّل مرتجع أو استبدال منها." />
      <div className="relative mb-4 max-w-md">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input aria-label="ابحث في الفواتير" placeholder="رقم الفاتورة أو موبايل العميل" value={query} onChange={(event) => setQuery(event.target.value)} className="ps-9" />
      </div>
      <Panel>
        {!sales ? (
          <Loading />
        ) : sales.length === 0 ? (
          <Empty title={query ? 'مفيش فاتورة بالرقم ده' : 'لسه مفيش فواتير'} hint={query ? undefined : 'أول عملية بيع من الكاشير هتظهر هنا.'} />
        ) : (
          <ul className="divide-y divide-line">
            {sales.map((sale) => {
              const returned = sum(sale.items, (item) => item.returnedQty);
              return (
                <li key={sale.id}>
                  <button type="button" onClick={() => setOpenId(sale.id)} className="flex w-full items-center gap-4 px-5 py-3 text-start hover:bg-subtle">
                    <span className="num w-24 font-medium">{saleNumber(sale.seq)}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">
                      {sale.items.map((item) => item.name).join('، ')}
                    </span>
                    {returned > 0 && <Badge tone="warn">مرتجع {returned}</Badge>}
                    <span className="hidden w-20 text-sm text-muted sm:block">{paymentLabels[sale.paymentMethod]}</span>
                    <span className="num hidden w-36 text-sm text-muted md:block">{formatDateTime(sale.createdAt)}</span>
                    <span className="num w-24 text-end font-semibold">{egp(sale.total)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {open && <SaleModal sale={open} onClose={() => setOpenId(null)} onChanged={() => mutate()} />}
    </div>
  );
}

function SaleModal({ sale, onClose, onChanged }: { sale: Sale; onClose: () => void; onChanged: () => void }) {
  const { busy, run } = useAction();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
  // A discounted invoice refunds what was actually paid for each piece.
  const paidRatio = Number(sale.subtotal) > 0 ? (Number(sale.subtotal) - Number(sale.discount)) / Number(sale.subtotal) : 1;
  const [exchanging, setExchanging] = useState(false);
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
          <Button busy={busy} disabled={items.length === 0} onClick={returnItems}>
            {refund > 0 ? `مرتجع — ردّ ${egp(refund)}` : 'مرتجع بفلوس'}
          </Button>
          <Button variant="primary" disabled={items.length === 0} onClick={() => setExchanging(true)}>
            استبدال بقطعة تانية
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        {formatDateTime(sale.createdAt)} — {sale.cashier.name} — {paymentLabels[sale.paymentMethod]}
      </p>
      {Number(sale.exchangeCredit) > 0 && <p className="mb-2 text-sm text-muted">فاتورة استبدال — رصيد المرتجع <span className="num">{egp(sale.exchangeCredit)}</span></p>}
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
