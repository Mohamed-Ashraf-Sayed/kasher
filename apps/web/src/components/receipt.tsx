'use client';

import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { num, paymentLabels, saleNumber } from '@/lib/format';
import type { Sale, StoreSettings } from '@/lib/types';

export type ReceiptSale = Pick<
  Sale,
  'seq' | 'createdAt' | 'items' | 'subtotal' | 'discount' | 'couponCode' | 'exchangeCredit' | 'total' | 'vat' | 'paid' | 'paymentMethod' | 'customerName' | 'customerPhone'
> & { cashier: { name: string } };

const dateFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' });
export const receiptDate = (iso: string) => dateFormat.format(new Date(iso));
export const receiptTime = (iso: string) => timeFormat.format(new Date(iso));

/** Every amount the receipt shows, worked out once so the screen and the thermal printer agree. */
export function receiptTotals(sale: ReceiptSale) {
  const pieces = sale.items.reduce((total, item) => total + item.quantity, 0);
  const listTotal = sale.items.reduce((total, item) => total + Number(item.listPrice ?? item.unitPrice) * item.quantity, 0);
  const lineDiscounts = listTotal - Number(sale.subtotal);
  const change = Number(sale.paid) - Number(sale.total);
  return { pieces, listTotal, lineDiscounts, change };
}

/**
 * The customer's receipt, laid out for an 80 mm thermal roll: black on white only,
 * so what the screen shows is exactly what comes out of the printer.
 */
export function Receipt({ sale, store }: { sale: ReceiptSale; store: StoreSettings | undefined }) {
  const { pieces, listTotal, lineDiscounts, change } = receiptTotals(sale);
  const number = sale.seq ? saleNumber(sale.seq) : null;
  const returnDays = store?.returnDays ?? 14;

  return (
    <div id="receipt" className="mx-auto w-full max-w-[340px] bg-white px-6 pt-7 text-[13px] leading-snug text-black shadow-lift">
      {/* Shop */}
      <header className="text-center">
        <p className="text-[30px] leading-none font-black tracking-[0.22em]" dir="ltr">
          {(store?.name || 'VERO').toUpperCase()}
        </p>
        {store?.address && <p className="mt-3 text-[12px]">{store.address}</p>}
        {store?.phone && (
          <p className="num text-[12px]" dir="ltr">
            {store.phone}
          </p>
        )}
      </header>

      {/* What this paper is */}
      <div className="mt-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-black" />
        <span className="rounded-full bg-black px-3 py-1 text-[12px] font-semibold text-white">{number ? 'فاتورة بيع' : 'فاتورة مؤقتة'}</span>
        <span className="h-px flex-1 bg-black" />
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5">
        <Meta label="رقم الفاتورة" value={number ?? '—'} ltr />
        <Meta label="الكاشير" value={sale.cashier.name} end />
        <Meta label="التاريخ" value={receiptDate(sale.createdAt)} />
        <Meta label="الساعة" value={receiptTime(sale.createdAt)} end />
        {sale.customerName && <Meta label="العميل" value={sale.customerName} />}
        {sale.customerPhone && <Meta label="الموبايل" value={sale.customerPhone} ltr end />}
      </dl>

      {/* Lines */}
      <table className="mt-5 w-full border-collapse">
        <thead>
          <tr className="border-y-2 border-black text-[11px] font-semibold">
            <th className="py-1.5 text-start">الصنف</th>
            <th className="w-9 py-1.5 text-center">كمية</th>
            <th className="w-14 py-1.5 text-end">السعر</th>
            <th className="w-16 py-1.5 text-end">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((item) => (
            <tr key={item.id} className="border-b border-dashed border-black/40 align-top">
              <td className="py-2.5 pe-2">
                <p className="font-semibold">{item.name}</p>
                <p className="mt-0.5 text-[11px] text-black/60">
                  {item.color} · {item.size}
                </p>
                <p className="num text-[10px] text-black/50" dir="ltr" style={{ textAlign: 'right' }}>
                  {item.sku}
                </p>
              </td>
              <td className="num py-2.5 text-center">{item.quantity}</td>
              <td className="num py-2.5 text-end">
                {num(item.unitPrice)}
                {item.listPrice && <s className="block text-[10px] text-black/50">{num(item.listPrice)}</s>}
              </td>
              <td className="num py-2.5 text-end font-semibold">{num(Number(item.unitPrice) * item.quantity)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Money */}
      <dl className="mt-3 space-y-1.5">
        <Row label="عدد القطع" value={String(pieces)} />
        {lineDiscounts > 0 ? (
          <>
            <Row label="قبل الخصم" value={num(listTotal)} />
            <Row label="خصم على الأصناف" value={`− ${num(lineDiscounts)}`} />
          </>
        ) : (
          <Row label="المجموع" value={num(sale.subtotal)} />
        )}
        {Number(sale.discount) > 0 && <Row label={`خصم الفاتورة${sale.couponCode ? ` (${sale.couponCode})` : ''}`} value={`− ${num(sale.discount)}`} />}
        {Number(sale.exchangeCredit) > 0 && <Row label="رصيد استبدال" value={`− ${num(sale.exchangeCredit)}`} />}
      </dl>

      <div className="mt-3 flex items-center justify-between rounded-[6px] bg-black px-3.5 py-3 text-white">
        <span className="text-[15px] font-semibold">الإجمالي</span>
        <span className="num text-[22px] leading-none font-bold">
          {num(sale.total)} <span className="text-[12px] font-medium">ج.م</span>
        </span>
      </div>

      <dl className="mt-3 space-y-1.5">
        <Row label={`المدفوع (${paymentLabels[sale.paymentMethod]})`} value={num(sale.paid)} />
        {change > 0 && <Row label="الباقي للعميل" value={num(change)} strong />}
      </dl>

      {Number(sale.vat) > 0 && (
        <p className="mt-3 border-t border-dashed border-black/40 pt-2.5 text-center text-[11px] text-black/70">
          الأسعار شاملة ضريبة القيمة المضافة <span className="num">{store?.vatPercent}%</span> بقيمة <span className="num">{num(sale.vat)}</span>
          {store?.taxNumber && (
            <span className="block">
              رقم التسجيل الضريبي <span dir="ltr" className="num">{store.taxNumber}</span>
            </span>
          )}
        </p>
      )}

      {/* The number as a barcode, for finding this sale again at the counter. */}
      {number && (
        <div className="mt-5 flex flex-col items-center border-t-2 border-black pt-4">
          <ReceiptBarcode value={number} />
          <p className="num mt-1 text-[11px] tracking-[0.2em]" dir="ltr">
            {number}
          </p>
        </div>
      )}
      {!number && <p className="mt-4 border-t-2 border-black pt-3 text-center text-[11px] font-semibold">الرقم هيتسجّل أول ما الجهاز يتصل بالسيرفر</p>}

      <footer className="mt-4 pb-5 text-center">
        <p className="text-[11px] leading-relaxed text-black/70">
          الاستبدال والاسترجاع خلال <span className="num">{returnDays}</span> يوم من تاريخ الفاتورة، بشرط تقديم الفاتورة.
        </p>
        <p className="mt-3 text-[14px] font-semibold">شكراً لزيارتك</p>
      </footer>
      <div className="receipt-edge -mx-6" aria-hidden />
    </div>
  );
}

function Meta({ label, value, ltr, end }: { label: string; value: string; ltr?: boolean; end?: boolean }) {
  return (
    <div className={end ? 'text-end' : undefined}>
      <dt className="text-[10px] text-black/55">{label}</dt>
      <dd className={ltr ? 'num font-semibold' : 'font-semibold'} dir={ltr ? 'ltr' : undefined} style={ltr ? { textAlign: end ? 'left' : 'right' } : undefined}>
        {value}
      </dd>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'flex justify-between font-semibold' : 'flex justify-between'}>
      <dt className={strong ? undefined : 'text-black/70'}>{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

function ReceiptBarcode({ value }: { value: string }) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (svg.current) JsBarcode(svg.current, value, { format: 'CODE128', displayValue: false, margin: 0, width: 1.6, height: 44 });
  }, [value]);
  return <svg ref={svg} aria-hidden className="max-w-full" />;
}
