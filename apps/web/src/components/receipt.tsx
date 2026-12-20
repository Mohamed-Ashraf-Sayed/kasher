'use client';

import { useEffect, useRef } from 'react';
import { invoiceLinks } from '@/lib/invoice-links';
import JsBarcode from 'jsbarcode';
import qrcode from 'qrcode-generator';
import { paymentLabels, saleNumber, shopNameParts } from '@/lib/format';
import type { Sale, StoreSettings } from '@/lib/types';

export type ReceiptSale = Pick<
  Sale,
  'seq' | 'createdAt' | 'items' | 'subtotal' | 'discount' | 'couponCode' | 'exchangeCredit' | 'total' | 'vat' | 'paid' | 'paymentMethod' | 'customerName' | 'customerPhone'
> & { returnEntry?: NonNullable<Sale['returns']>[number]; cashier: { name: string }; payments?: Sale['payments']; pointsDiscount?: string; pointsEarned?: number; tookBack?: Sale['tookBack'] };

const dateFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' });
export const receiptDate = (iso: string) => dateFormat.format(new Date(iso));
export const receiptTime = (iso: string) => timeFormat.format(new Date(iso));

/** Money on the receipt: always two decimals, like the shop's printed invoices. */
export const receiptMoney = (value: number | string) => Number(value).toFixed(2);

/** Date and time on one line, day first, on the twelve-hour clock: 12/12/2026 04:28, and ص or م beside it. */
export function receiptStamp(iso: string) {
  const date = new Date(iso);
  const two = (value: number) => String(value).padStart(2, '0');
  const hour = date.getHours() % 12 || 12;
  return { stamp: `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()} ${two(hour)}:${two(date.getMinutes())}`, half: date.getHours() < 12 ? 'ص' : 'م' };
}

/** A line's price: whole pounds as they are (800), anything else with its piastres. */
export const lineMoney = (value: number | string) => (Number.isInteger(Number(value)) ? String(Number(value)) : Number(value).toFixed(2));

/** The name at the top of the receipt: the receipt's own title when the shop set one, otherwise its name. */
export function receiptHeading(store?: StoreSettings): [string, string] {
  const title = store?.receiptTitle?.trim();
  return title ? [title, ''] : shopNameParts(store?.name);
}

/** Everything the receipt says, worked out once so the screen and the thermal printer agree. */
export function receiptTotals(sale: ReceiptSale, store?: StoreSettings) {
  const pieces = sale.items.reduce((total, item) => total + item.quantity, 0);
  const listTotal = sale.items.reduce((total, item) => total + Number(item.listPrice ?? item.unitPrice) * item.quantity, 0);
  const lineDiscounts = listTotal - Number(sale.subtotal);
  const net = Number(sale.total);
  const parts = sale.payments?.length ? sale.payments : [{ method: sale.paymentMethod, amount: sale.total }];
  // One way of paying is just named; several are listed with what each carried.
  const payment = parts.length === 1 ? paymentLabels[parts[0].method] : parts.map((part) => `${paymentLabels[part.method]} ${receiptMoney(part.amount)}`).join(' + ');
  // Cash is what a receipt means by default; only another way of paying gets its own line.
  const showPayment = parts.length > 1 || parts[0].method !== 'CASH';
  const change = Number(sale.paid) - net;
  const entry = sale.returnEntry;
  const original = entry ? sale : sale.tookBack?.sale;
  const operation = entry ?? sale.tookBack;
  const base = typeof window === 'undefined' ? '' : window.location.origin + (process.env.NEXT_PUBLIC_BASE_PATH ?? (window.location.pathname.startsWith('/cashier/') ? '/cashier' : ''));
  const reference = original && operation ? {
    ...invoiceLinks(original.seq, operation.id, base),
    number: saleNumber(original.seq),
    purchase: original.createdAt ? receiptStamp(original.createdAt).stamp.split(' ')[0] : 'غير متاح',
    date: receiptStamp(operation.createdAt || sale.createdAt),
    label: entry?.exchangeSale || !entry ? 'تاريخ الاستبدال' : 'تاريخ الإرجاع',
    detail: entry?.exchangeSale ? `استبدال بفاتورة ${saleNumber(entry.exchangeSale.seq)}` : '',
  } : null;
  const usedCredit = Number(sale.exchangeCredit) || 0;
  // An exchange invoice says what came back, what it was worth, and where the difference went.
  const back = entry ? null : sale.tookBack;
  const refunded = Number(back?.amount ?? 0);
  const exchange = back
    ? {
        from: saleNumber(back.sale.seq),
        pieces: back.items ?? [],
        credit: Number(sale.exchangeCredit) + refunded,
        settle: refunded > 0 ? `مردود للعميل ${paymentLabels[back.method]}: ${receiptMoney(refunded)}` : net > 0 ? `فرق مدفوع من العميل: ${receiptMoney(net)}` : 'استبدال بنفس القيمة',
      }
    : null;
  return {
    reference,
    phone: store?.phone?.trim() || '01006000675',
    exchange,
    pieces,
    listTotal,
    lineDiscounts,
    net,
    /** Every reduction together: on pieces, on the invoice and by points. */
    discount: Math.max(0, listTotal - net - usedCredit),
    /** Value of returned pieces that paid for part of this invoice. */
    usedCredit,
    payment,
    showPayment,
    change: change > 0.009 ? change : 0,
    customer: sale.customerName || 'عميل نقدي',
    policy: store?.receiptNote?.trim() || 'الاستبدال والاسترجاع خلال 14 يومًا',
    socialUrl: store?.socialUrl?.trim() || '',
    socialLabel: store?.socialLabel?.trim() || 'تابعونا على فيسبوك',
  };
}

/** The dark squares of a QR code for `text`, row by row. */
export function qrMatrix(text: string) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => code.isDark(row, column)));
}

export const MADAR_SIGNATURE = 'مدار للحلول البرمجية';

/**
 * The customer's receipt, laid out for an 80 mm thermal roll: black on white only,
 * so what the screen shows is exactly what comes out of the printer.
 */
export function Receipt({ sale, store }: { sale: ReceiptSale; store: StoreSettings | undefined }) {
  const totals = receiptTotals(sale, store);
  const [shopName, shopNameAr] = receiptHeading(store);
  const { reference } = totals;
  const entry = sale.returnEntry;
  const number = sale.seq ? saleNumber(sale.seq) : null;

  return (
    <div id="receipt" className="mx-auto w-full max-w-[340px] bg-white px-5 pt-6 text-[13px] leading-snug text-black shadow-lift">
      {/* On a roll the browser's own margins cost 2 cm of an 8 cm paper and cut the side off; none also drops its header and footer lines. */}
      <style>{'@page { margin: 0; }'}</style>
      {/* A long name is set smaller so it stays on one line of a 72 mm roll. */}
      <p className={`text-center leading-none font-black tracking-[0.04em] whitespace-nowrap ${shopName.length > 6 ? 'text-[32px]' : 'text-[46px]'}`} dir="ltr">
        {shopName.toUpperCase()}
      </p>
      {shopNameAr && <p className="mt-1.5 text-center text-[17px] leading-none font-bold">{shopNameAr}</p>}
      {store?.address && <p className="mt-2 text-center text-[12px]">{store.address}</p>}

      {reference && (
        <section className="mt-3 break-inside-avoid text-center">
          <h2 className="text-lg font-black">{entry ? 'فاتورة مرتجع' : 'فاتورة استبدال'}</h2>
          <p className="font-bold">الفاتورة الأصلية <bdo dir="ltr">{reference.number}</bdo></p>
          <QrCode value={reference.original} />
          <div className="num mt-1 space-y-1 border-2 border-black p-2 text-sm font-bold">
            <p>تاريخ الشراء الأصلي <bdo dir="ltr">{reference.purchase}</bdo></p>
            <p>{reference.label} <bdo dir="ltr">{reference.date.stamp}</bdo> {reference.date.half}</p>
          </div>
        </section>
      )}
      {entry ? (
        <section className="mt-3">
          <h3 className="border-b border-black pb-1 font-bold">الأصناف المرتجعة ({entry.pieces})</h3>
          {entry.items?.length ? entry.items.map((piece, index) => (
            <div key={index} className="flex justify-between gap-2 border-b border-dashed py-2">
              <div><strong>{piece.name}</strong><p>{piece.color} / <bdi>{piece.size}</bdi> × {piece.quantity}</p></div>
              <span className="num">{receiptMoney(piece.value)}</span>
            </div>
          )) : <p>تفاصيل الأصناف غير مسجلة لهذا المرتجع القديم</p>}
          <p className="text-center font-bold">{reference?.detail}</p>
          <p className="mt-2 text-center text-base font-bold">المبلغ المردود {receiptMoney(entry.amount)}</p>
          {Number(entry.amount) > 0 && <p className="text-center">{paymentLabels[entry.method]}</p>}
        </section>
      ) : (
        <>
          {/* Who, when and how it was paid on one side; the invoice number as bars on the other. */}
          <div className="mt-4 flex items-start gap-3">
            <dl className="min-w-0 flex-1 space-y-1">
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 font-semibold">التاريخ</dt>
                {/* Time and date wrap as two pieces on a narrow roll instead of running into the invoice number. */}
                <dd className="num flex min-w-0 flex-wrap gap-x-1.5">
                  <span className="whitespace-nowrap">
                    {receiptStamp(sale.createdAt).half} <bdo dir="ltr">{receiptStamp(sale.createdAt).stamp.split(' ')[1]}</bdo>
                  </span>
                  <bdo dir="ltr" className="whitespace-nowrap">
                    {receiptStamp(sale.createdAt).stamp.split(' ')[0]}
                  </bdo>
                </dd>
              </div>
              <Meta label="العميل" value={totals.customer} />
              {sale.customerPhone && <Meta label="الموبايل" value={sale.customerPhone} ltr />}
              <Meta label="الكاشير" value={sale.cashier.name} />
              {totals.showPayment && <Meta label="الدفع" value={totals.payment} />}
            </dl>
            <div className="w-[92px] shrink-0 text-center">
              {number ? (
                <>
                  <p className="num mb-0.5 text-[11px] font-semibold" dir="ltr">
                    {number}
                  </p>
                  <ReceiptBarcode value={number} />
                </>
              ) : (
                <p className="text-[11px] font-semibold">فاتورة مؤقتة — الرقم بعد الاتصال</p>
              )}
            </div>
          </div>

          <table className="mt-4 w-full border-collapse">
            <thead>
              {/* Solid black with white labels: a grey band comes out of the shop's printer as black blotches round each word. */}
              <tr className="bg-black text-[12.5px] font-bold text-white print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]">
                <th className="px-2 py-1.5 text-start">الصنف</th>
                <th className="w-10 py-1.5 text-center">الكمية</th>
                <th className="w-14 py-1.5 text-center">السعر</th>
                <th className="w-16 px-2 py-1.5 text-end">الاجمالي</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((item) => (
                <tr key={item.id} className="border-b border-black/50 align-top">
                  <td className="px-2 py-2">
                    <p className="font-semibold">{item.name}</p>
                    <p className="text-[11px]">
                      {item.color} / <bdo dir="ltr">{item.size}</bdo>
                    </p>
                  </td>
                  <td className="num py-2 text-center">{item.quantity}</td>
                  <td className="num py-2 text-center">{lineMoney(item.listPrice ?? item.unitPrice)}</td>
                  <td className="num px-2 py-2 text-end font-semibold">{lineMoney(Number(item.listPrice ?? item.unitPrice) * item.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {totals.exchange && (
            <div className="mt-3 border-2 border-black px-2 py-2 text-[12px]">
              <p className="text-center text-[13px] font-bold">
                استبدال من فاتورة <bdo dir="ltr" className="num">{totals.exchange.from}</bdo>
              </p>
              {totals.exchange.pieces.map((piece, index) => (
                <p key={index} className="mt-1 flex justify-between gap-2">
                  <span className="min-w-0">
                    مرتجع: {piece.name} — {piece.color} / <bdo dir="ltr">{piece.size}</bdo> × <span className="num">{piece.quantity}</span>
                  </span>
                  <span className="num shrink-0 font-semibold">{receiptMoney(piece.value)}</span>
                </p>
              ))}
              <p className="mt-1.5 flex justify-between gap-2 border-t border-black/50 pt-1.5 font-semibold">
                <span>قيمة المرتجع</span>
                <span className="num">{receiptMoney(totals.exchange.credit)}</span>
              </p>
              <p className="mt-1 text-center text-[13px] font-bold">{totals.exchange.settle}</p>
            </div>
          )}

          <dl className="mt-4 space-y-1 text-center text-[17px] font-bold">
            <Total label="إجمالي الفاتورة" value={receiptMoney(totals.listTotal)} />
            <Total label="الخصم" value={lineMoney(totals.discount)} />
            {totals.usedCredit > 0 && <Total label="رصيد المرتجع" value={`− ${receiptMoney(totals.usedCredit)}`} />}
            <Total label="صافي المبلغ" value={receiptMoney(totals.net)} />
          </dl>
          {totals.change > 0 && (
            <p className="mt-2 text-center text-[12px]">
              المدفوع <span className="num font-semibold">{receiptMoney(sale.paid)}</span> — الباقي <span className="num font-semibold">{receiptMoney(totals.change)}</span>
            </p>
          )}
          {(sale.pointsEarned ?? 0) > 0 && (
            <p className="mt-1 text-center text-[12px]">
              نقاط اتضافت لحسابك: <span className="num font-semibold">{sale.pointsEarned}</span>
            </p>
          )}

          {Number(sale.vat) > 0 && (
            <p className="mt-3 border-t border-dashed border-black/40 pt-2 text-center text-[11px]">
              الأسعار شاملة ضريبة القيمة المضافة <span className="num">{store?.vatPercent}%</span> بقيمة <span className="num">{receiptMoney(sale.vat)}</span>
              {store?.taxNumber && (
                <span className="block">
                  رقم التسجيل الضريبي <span dir="ltr" className="num">{store.taxNumber}</span>
                </span>
              )}
            </p>
          )}

        </>
      )}
      {totals.phone && (
        <p className="mt-4 flex items-center justify-center gap-1.5 text-[15px] font-bold">
          <span dir="ltr" className="num whitespace-nowrap">{totals.phone}</span>
          <WhatsAppMark />
        </p>
      )}
      {reference ? (
        <div className="mt-3 break-inside-avoid text-center">
          <p className="font-bold">تفاصيل المرتجع</p>
          <QrCode value={reference.returned} />
        </div>
      ) : totals.socialUrl && (
        <div className="mt-2 flex flex-col items-center">
          <p className="flex items-center gap-2 text-[17px] font-bold">
            {totals.socialLabel}
            {/facebook\.com|fb\.com/i.test(totals.socialUrl) ? <FacebookMark /> : <WebsiteMark />}
          </p>
          <QrCode value={totals.socialUrl} />
        </div>
      )}

      <footer className="mt-4 pb-4 text-center">
        <p className="text-[12.5px] font-semibold">{totals.policy}</p>
        <p className="mt-1.5 text-[10px] text-black/70">{MADAR_SIGNATURE}</p>
      </footer>
      <div className="receipt-edge -mx-5" aria-hidden />
    </div>
  );
}

function Meta({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex gap-2">
      <dt className="w-14 shrink-0 font-semibold">{label}</dt>
      <dd className={ltr ? 'num min-w-0' : 'min-w-0'}>{ltr ? <bdo dir="ltr">{value}</bdo> : value}</dd>
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-center gap-2">
      <dt>{label} :</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

function ReceiptBarcode({ value }: { value: string }) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!svg.current) return;
    JsBarcode(svg.current, value, { format: 'CODE128', displayValue: false, margin: 0, width: 1, height: 30 });
    svg.current.setAttribute('width', '100%');
    svg.current.setAttribute('preserveAspectRatio', 'none');
  }, [value]);
  return <svg ref={svg} aria-hidden className="block w-full" />;
}

function QrCode({ value }: { value: string }) {
  const cells = qrMatrix(value);
  const size = cells.length;
  return (
    <svg viewBox={`-4 -4 ${size + 8} ${size + 8}`} className="mx-auto block size-[156px]" shapeRendering="crispEdges" role="img" aria-label="رمز QR">
      {cells.flatMap((row, y) => row.map((dark, x) => (dark ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
    </svg>
  );
}

/** The WhatsApp mark in black, as the receipt prints it beside the numbers. */
function WhatsAppMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-5 shrink-0" aria-hidden>
      <path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.4 4.8 5-1.3A9.8 9.8 0 1 0 12 2.2Zm0 1.8a8 8 0 1 1-4.1 14.9l-.3-.2-2.9.8.8-2.8-.2-.3A8 8 0 0 1 12 4Z" />
      <path d="M8.6 7.3c-.2 0-.5 0-.7.3-.3.3-1 .9-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5 0 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4l-.5-.3-1.9-.9c-.3-.1-.5-.1-.7.1l-.9 1.1c-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.4.1-.6l.5-.6.3-.5v-.5l-.9-2.1c-.2-.5-.4-.5-.6-.5h-.5Z" />
    </svg>
  );
}

/** The Facebook mark: a square with the f cut out of it. */
/** A globe, for a QR that opens the shop's own website. */
function WebsiteMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
    </svg>
  );
}

function FacebookMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0" aria-hidden>
      <path d="M3 3h18v18h-5.6v-7h2.4l.4-2.8h-2.8V9.4c0-.8.2-1.4 1.4-1.4h1.5V5.5a19 19 0 0 0-2.2-.1c-2.2 0-3.7 1.3-3.7 3.8v2H10V14h2.4v7H3V3Z" />
    </svg>
  );
}
