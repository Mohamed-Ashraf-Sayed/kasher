'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Receipt, Shirt, Undo2, Wallet } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels, saleNumber, sum } from '@/lib/format';
import type { PaymentMethod, Sale } from '@/lib/types';
import { Badge, Button, Empty, Input, Loading, Modal, PageHeader, SearchField, Select, StatCard, StatGrid, TableCard, cx, table, useAction } from '@/components/ui';
import { ExchangeModal } from '@/components/exchange';

const statusOf = (sale: Sale) => {
  const pieces = sum(sale.items, (item) => item.quantity);
  const returned = sum(sale.items, (item) => item.returnedQty);
  if (returned === 0) return { tone: 'ok' as const, label: 'مكتملة' };
  return returned >= pieces ? { tone: 'alert' as const, label: 'مرتجعة' } : { tone: 'warn' as const, label: 'مرتجع جزئي' };
};

export default function SalesPage() {
  const [query, setQuery] = useState('');
  const [method, setMethod] = useState<'ALL' | PaymentMethod>('ALL');
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: sales, mutate } = useSWR<Sale[]>(`/sales?q=${encodeURIComponent(query.trim())}`, fetcher, { keepPreviousData: true });
  const open = sales?.find((sale) => sale.id === openId);
  const shown = (sales ?? []).filter((sale) => method === 'ALL' || sale.paymentMethod === method);

  const today = new Date().toDateString();
  const todays = (sales ?? []).filter((sale) => new Date(sale.createdAt).toDateString() === today);
  const todayTotal = sum(todays, (sale) => Number(sale.total));
  const returnedPieces = sum(sales ?? [], (sale) => sum(sale.items, (item) => item.returnedQty));

  return (
    <div className="mx-auto max-w-[96rem] px-4 pb-6 lg:px-0">
      <PageHeader title="الفواتير" description="فواتير المحل. افتح أي فاتورة عشان تسجّل مرتجع أو استبدال منها." />
      <StatGrid>
        <StatCard icon={Wallet} accent label="مبيعات النهارده" value={egp(todayTotal)} footer={`${num(todays.length)} فاتورة`} />
        <StatCard icon={Receipt} label="متوسط الفاتورة" value={egp(todays.length ? Math.round(todayTotal / todays.length) : 0)} footer="فواتير النهارده" />
        <StatCard icon={Shirt} label="قطع اتباعت النهارده" value={num(sum(todays, (sale) => sum(sale.items, (item) => item.quantity)))} footer="من كل الفواتير" />
        <StatCard icon={Undo2} tone={returnedPieces ? 'warn' : undefined} label="قطع رجعت" value={num(returnedPieces)} footer="في آخر 100 فاتورة" />
      </StatGrid>
      <TableCard
        title="كل الفواتير"
        tools={
          <>
            <SearchField value={query} onChange={setQuery} placeholder="رقم الفاتورة أو موبايل العميل" label="ابحث في الفواتير" className="w-full sm:w-72" />
            <Select aria-label="طريقة الدفع" value={method} onChange={(event) => setMethod(event.target.value as 'ALL' | PaymentMethod)} className="w-auto! pe-9 font-medium">
              <option value="ALL">كل طرق الدفع</option>
              {(Object.keys(paymentLabels) as PaymentMethod[]).map((key) => (
                <option key={key} value={key}>
                  {paymentLabels[key]}
                </option>
              ))}
            </Select>
          </>
        }
      >
        {!sales ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Empty title={query || method !== 'ALL' ? 'مفيش فواتير بالبحث ده' : 'لسه مفيش فواتير'} hint={query ? undefined : 'أول عملية بيع من الكاشير هتظهر هنا.'} />
        ) : (
          <div className={table.wrap}>
            <table className={cx(table.table, 'min-w-[820px]')}>
              <thead>
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>رقم الفاتورة</th>
                  <th scope="col" className={table.th}>التاريخ</th>
                  <th scope="col" className={table.th}>العميل</th>
                  <th scope="col" className={table.th}>الأصناف</th>
                  <th scope="col" className={table.th}>الدفع</th>
                  <th scope="col" className={table.th}>الحالة</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((sale) => {
                  const status = statusOf(sale);
                  return (
                    <tr key={sale.id} className={table.row} onClick={() => setOpenId(sale.id)}>
                      <td className={table.td}>
                        <button type="button" onClick={() => setOpenId(sale.id)} className="num font-medium text-ink hover:text-denim" dir="ltr">
                          {saleNumber(sale.seq)}
                        </button>
                      </td>
                      <td className={cx(table.td, 'num whitespace-nowrap text-body')}>{formatDateTime(sale.createdAt)}</td>
                      <td className={table.td}>
                        {sale.customerName ? <span className="text-ink">{sale.customerName}</span> : <span className="text-muted">عميل المحل</span>}
                        <span className="block text-[12.5px] text-muted">{sale.cashier.name}</span>
                      </td>
                      <td className={cx(table.td, 'max-w-[18rem]')}>
                        <span className="block truncate text-body">{[...new Set(sale.items.map((item) => item.name))].join('، ')}</span>
                        <span className="num text-[12.5px] text-muted">{num(sum(sale.items, (item) => item.quantity))} قطعة</span>
                      </td>
                      <td className={cx(table.td, 'text-body')}>{paymentLabels[sale.paymentMethod]}</td>
                      <td className={table.td}>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </td>
                      <td className={cx(table.td, 'num text-end font-medium whitespace-nowrap text-ink')}>{egp(sale.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </TableCard>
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
