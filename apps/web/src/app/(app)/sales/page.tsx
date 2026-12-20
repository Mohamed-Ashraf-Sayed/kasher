'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Receipt, Shirt, Undo2, Wallet } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels, saleNumber, sum } from '@/lib/format';
import type { PaymentMethod, Sale } from '@/lib/types';
import { Badge, Empty, Loading, PageHeader, SearchField, Select, StatCard, StatGrid, TableCard, cx, table } from '@/components/ui';
import { readInvoiceLink } from '@/lib/invoice-links';
import { SaleModal, ScannedInvoice, useInvoiceScan } from '@/components/sale-return';

const statusOf = (sale: Sale) => {
  const pieces = sum(sale.items, (item) => item.quantity);
  const returned = sum(sale.items, (item) => item.returnedQty);
  if (returned === 0) return { tone: 'ok' as const, label: 'مكتملة' };
  return returned >= pieces ? { tone: 'alert' as const, label: 'مرتجعة' } : { tone: 'warn' as const, label: 'مرتجع جزئي' };
};

export default function SalesPage() {
  const [linked, setLinked] = useState<ReturnType<typeof readInvoiceLink>>(null);
  useEffect(() => { setLinked(readInvoiceLink(window.location.href)); }, []);
  const [query, setQuery] = useState('');
  const scan = useInvoiceScan(query);
  const scanned = linked ?? scan;
  const [method, setMethod] = useState<'ALL' | PaymentMethod>('ALL');
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: sales, mutate } = useSWR<Sale[]>(`/sales?q=${encodeURIComponent(scanned ? '' : query.trim())}`, fetcher, { keepPreviousData: true });
  const open = sales?.find((sale) => sale.id === openId);
  const shown = (sales ?? []).filter((sale) => method === 'ALL' || sale.paymentMethod === method);

  const today = new Date().toDateString();
  const todays = (sales ?? []).filter((sale) => new Date(sale.createdAt).toDateString() === today);
  const todayTotal = sum(todays, (sale) => Number(sale.total));
  const returnedPieces = sum(sales ?? [], (sale) => sum(sale.items, (item) => item.returnedQty));

  return (
    <div className="px-4 pb-6 lg:px-0">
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
          <div className={cx(table.wrap, 'xl:max-h-[calc(100dvh-29.3rem)] xl:min-h-40 xl:overflow-y-auto [&_th]:sticky [&_th]:top-0 [&_th]:z-[1] [&_th]:bg-subtle')}>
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
                        <span className="block text-[13px] text-muted">{sale.cashier.name}</span>
                      </td>
                      <td className={cx(table.td, 'max-w-[18rem]')}>
                        <span className="block truncate text-body">{[...new Set(sale.items.map((item) => item.name))].join('، ')}</span>
                        <span className="num text-[13px] text-muted">{num(sum(sale.items, (item) => item.quantity))} قطعة</span>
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
      {scanned && <ScannedInvoice target={scanned} changed={() => mutate()} close={() => {
        if (linked) window.history.replaceState(null, '', window.location.pathname);
        setLinked(null);
        setQuery('');
      }} />}
      {open && <SaleModal sale={open} onClose={() => setOpenId(null)} onChanged={() => mutate()} />}
    </div>
  );
}
