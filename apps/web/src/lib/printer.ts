import { OPEN_DRAWER, concat, receiptJob, toMono } from './escpos';
import JsBarcode from 'jsbarcode';
import { num, saleNumber } from './format';
import type { StoreSettings } from './types';
import { receiptDate, receiptTime, receiptTotals, type ReceiptSale } from '@/components/receipt';

/**
 * Direct printing to a thermal receipt printer over Web Serial (Chrome and Edge on a computer).
 * The printer is chosen once per device; after that receipts print with no dialog,
 * and a cash drawer plugged into the printer opens with them.
 */

const KEY = 'vero.printer';

export interface PrinterSettings {
  enabled: boolean;
  paper: 58 | 80;
  baudRate: number;
  autoPrint: boolean;
  openDrawer: boolean;
  /** How many receipts come out for each sale. */
  copies: number;
}

const defaults: PrinterSettings = { enabled: false, paper: 80, baudRate: 9600, autoPrint: true, openDrawer: true, copies: 1 };

export function printerSettings(): PrinterSettings {
  try {
    return { ...defaults, ...JSON.parse(window.localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return defaults;
  }
}

export function savePrinterSettings(settings: PrinterSettings) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {}
}

// The parts of Web Serial used here (not yet in TypeScript's DOM library).
interface SerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: WritableStream<Uint8Array> | null;
}
interface Serial {
  requestPort(): Promise<SerialPort>;
  getPorts(): Promise<SerialPort[]>;
}
const serial = () => (navigator as Navigator & { serial?: Serial }).serial;

export const directPrintSupported = () => typeof navigator !== 'undefined' && Boolean(serial());

/** Ask the cashier to pick the printer. Must be called from a click. */
export async function choosePrinter() {
  await serial()!.requestPort();
}

export const printerChosen = async () => directPrintSupported() && (await serial()!.getPorts()).length > 0;

async function send(bytes: Uint8Array) {
  const [port] = await serial()!.getPorts();
  if (!port) throw new Error('الطابعة مش متوصّلة — اختارها من «الطابعات والاسكنر»');
  await port.open({ baudRate: printerSettings().baudRate });
  try {
    const writer = port.writable!.getWriter();
    await writer.write(bytes);
    writer.releaseLock();
  } finally {
    await port.close();
  }
}

export const openDrawer = () => send(OPEN_DRAWER);

/** Draw the receipt the same way the screen shows it, as a picture the printer can take. */
function drawReceipt(sale: ReceiptSale, store: StoreSettings | undefined, paper: 58 | 80) {
  const width = paper === 80 ? 576 : 384;
  const scale = width / 576;
  const margin = Math.round(16 * scale);
  const inner = width - margin * 2;
  const family = getComputedStyle(document.body).fontFamily;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 1100 + sale.items.length * 110;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  context.strokeStyle = '#000';
  context.direction = 'rtl';
  context.textBaseline = 'top';
  const right = width - margin;
  const left = margin;
  let y = margin;

  const px = (size: number) => Math.round(size * scale);
  const text = (value: string, x: number, align: CanvasTextAlign, size: number, weight = 400, maxWidth = inner) => {
    context.font = `${weight} ${px(size)}px ${family}`;
    context.textAlign = align;
    context.fillText(value, x, y, maxWidth);
  };
  const row = (label: string, value: string, size = 22, weight = 400) => {
    text(label, right, 'right', size, weight);
    text(value, left, 'left', size, weight);
    y += px(size + 12);
  };
  const line = (thickness: number, dashed = false) => {
    context.lineWidth = thickness;
    context.setLineDash(dashed ? [6, 5] : []);
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.setLineDash([]);
  };

  // Shop
  text((store?.name || 'VERO').toUpperCase(), width / 2, 'center', 54, 900);
  y += px(70);
  if (store?.address) {
    text(store.address, width / 2, 'center', 20);
    y += px(28);
  }
  if (store?.phone) {
    text(store.phone, width / 2, 'center', 20);
    y += px(28);
  }

  // What this paper is: a black pill between two rules.
  y += px(14);
  const title = sale.seq ? 'فاتورة بيع' : 'فاتورة مؤقتة';
  context.font = `600 ${px(21)}px ${family}`;
  const pillWidth = context.measureText(title).width + px(36);
  const pillHeight = px(36);
  context.fillRect(margin, y + pillHeight / 2, (inner - pillWidth) / 2 - px(10), 2);
  context.fillRect(width / 2 + pillWidth / 2 + px(10), y + pillHeight / 2, (inner - pillWidth) / 2 - px(10), 2);
  context.beginPath();
  context.roundRect(width / 2 - pillWidth / 2, y, pillWidth, pillHeight, pillHeight / 2);
  context.fill();
  context.fillStyle = '#fff';
  y += px(7);
  text(title, width / 2, 'center', 21, 600);
  context.fillStyle = '#000';
  y += pillHeight - px(7) + px(18);

  // Who and when
  const meta = (pairs: [string, string][]) => {
    text(pairs[0][0], right, 'right', 16);
    if (pairs[1]) text(pairs[1][0], left, 'left', 16);
    y += px(22);
    text(pairs[0][1], right, 'right', 21, 600, inner / 2);
    if (pairs[1]) text(pairs[1][1], left, 'left', 21, 600, inner / 2);
    y += px(34);
  };
  meta([
    ['رقم الفاتورة', sale.seq ? saleNumber(sale.seq) : '—'],
    ['الكاشير', sale.cashier.name],
  ]);
  meta([
    ['التاريخ', receiptDate(sale.createdAt)],
    ['الساعة', receiptTime(sale.createdAt)],
  ]);
  if (sale.customerName || sale.customerPhone) {
    meta([
      ['العميل', sale.customerName ?? '—'],
      ['الموبايل', sale.customerPhone ?? ''],
    ]);
  }

  // Lines: name on its own row, then colour, size and the numbers under it.
  y += px(6);
  line(3);
  y += px(10);
  const qtyX = left + px(250);
  const priceX = left + px(150);
  text('الصنف', right, 'right', 17, 600);
  text('كمية', qtyX, 'center', 17, 600);
  text('السعر', priceX, 'left', 17, 600);
  text('الإجمالي', left, 'left', 17, 600);
  y += px(30);
  line(3);
  y += px(12);
  for (const item of sale.items) {
    text(item.name, right, 'right', 22, 600);
    y += px(32);
    text(`${item.color} · ${item.size}`, right, 'right', 18, 400, inner - px(330));
    text(String(item.quantity), qtyX, 'center', 20);
    text(num(item.unitPrice), priceX, 'left', 20);
    text(num(Number(item.unitPrice) * item.quantity), left, 'left', 20, 600);
    y += px(28);
    if (item.listPrice) {
      text(`بدل ${num(item.listPrice)}`, priceX, 'left', 15);
      y += px(22);
    }
    y += px(8);
    line(1, true);
    y += px(12);
  }

  // Money
  const { pieces, listTotal, lineDiscounts } = receiptTotals(sale);
  row('عدد القطع', String(pieces), 20);
  if (lineDiscounts > 0) {
    row('قبل الخصم', num(listTotal), 20);
    row('خصم على الأصناف', `- ${num(lineDiscounts)}`, 20);
  } else row('المجموع', num(sale.subtotal), 20);
  if (Number(sale.discount) > 0) row(`خصم الفاتورة${sale.couponCode ? ` (${sale.couponCode})` : ''}`, `- ${num(sale.discount)}`, 20);
  if (Number(sale.exchangeCredit) > 0) row('رصيد استبدال', `- ${num(sale.exchangeCredit)}`, 20);

  // The total, white on a black band.
  y += px(6);
  const bandHeight = px(64);
  context.beginPath();
  context.roundRect(margin, y, inner, bandHeight, px(8));
  context.fill();
  context.fillStyle = '#fff';
  const bandY = y;
  y = bandY + px(18);
  text('الإجمالي', right - px(18), 'right', 26, 700);
  y = bandY + px(12);
  text(`${num(sale.total)} ج.م`, left + px(18), 'left', 36, 800);
  context.fillStyle = '#000';
  y = bandY + bandHeight + px(16);


  if (Number(sale.vat) > 0) {
    line(1, true);
    y += px(10);
    text(`الأسعار شاملة ضريبة القيمة المضافة ${store?.vatPercent ?? ''}% بقيمة ${num(sale.vat)}`, width / 2, 'center', 17);
    y += px(26);
    if (store?.taxNumber) {
      text(`رقم التسجيل الضريبي ${store.taxNumber}`, width / 2, 'center', 17);
      y += px(26);
    }
  }

  // The sale number as a barcode.
  y += px(10);
  line(3);
  y += px(20);
  if (sale.seq) {
    const barcode = document.createElement('canvas');
    JsBarcode(barcode, saleNumber(sale.seq), { format: 'CODE128', displayValue: false, margin: 0, width: Math.max(2, Math.round(3 * scale)), height: px(80) });
    const barcodeWidth = Math.min(barcode.width, inner);
    context.drawImage(barcode, (width - barcodeWidth) / 2, y, barcodeWidth, barcode.height);
    y += barcode.height + px(8);
    text(saleNumber(sale.seq), width / 2, 'center', 18);
    y += px(34);
  } else {
    text('الرقم هيتسجّل أول ما الجهاز يتصل بالسيرفر', width / 2, 'center', 18, 600);
    y += px(34);
  }

  text(`الاستبدال والاسترجاع خلال ${store?.returnDays ?? 14} يوم من تاريخ الفاتورة،`, width / 2, 'center', 17);
  y += px(25);
  text('بشرط تقديم الفاتورة.', width / 2, 'center', 17);
  y += px(40);
  text('شكراً لزيارتك', width / 2, 'center', 24, 700);
  y += px(40);

  const height = Math.min(canvas.height, y + margin);
  return toMono(context.getImageData(0, 0, width, height).data, width, height);
}

/** Print a receipt straight to the thermal printer; with `kickDrawer`, the drawer opens first. */
export async function printReceipt(sale: ReceiptSale, store: StoreSettings | undefined, kickDrawer: boolean) {
  await document.fonts.ready;
  const { paper, copies } = printerSettings();
  const image = drawReceipt(sale, store, paper);
  const count = Math.min(3, Math.max(1, Math.floor(copies) || 1));
  // The drawer opens with the first copy only.
  const jobs = Array.from({ length: count }, (_, index) => receiptJob(image, { openDrawer: kickDrawer && index === 0 }));
  await send(concat(jobs));
}
