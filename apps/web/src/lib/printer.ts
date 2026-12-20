import { OPEN_DRAWER, concat, receiptJob, toMono } from './escpos';
import JsBarcode from 'jsbarcode';
import { agentPrint } from './agent';
import { num, paymentLabels, saleNumber } from './format';
import type { StoreSettings } from './types';
import { MADAR_SIGNATURE, lineMoney, qrMatrix, receiptHeading, receiptMoney, receiptStamp, receiptTotals, type ReceiptSale } from '@/components/receipt';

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
  /** Open the drawer whenever cash is put in outside a sale: a deposit, a customer settling, a hold's deposit. */
  drawerOnCashIn: boolean;
  /** How many receipts come out for each sale. */
  copies: number;
  /** The receipt printer's name in Windows, printed to through the print helper. Empty: a serial port instead. */
  windowsPrinter: string;
}

const defaults: PrinterSettings = { enabled: false, paper: 80, baudRate: 9600, autoPrint: true, openDrawer: true, drawerOnCashIn: true, copies: 1, windowsPrinter: '' };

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

export const printerChosenSerial = async () => directPrintSupported() && (await serial()!.getPorts()).length > 0;
export const printerChosen = async () => Boolean(printerSettings().windowsPrinter) || (directPrintSupported() && (await serial()!.getPorts()).length > 0);

async function send(bytes: Uint8Array) {
  const { windowsPrinter } = printerSettings();
  if (windowsPrinter) return agentPrint(windowsPrinter, bytes);
  if (!directPrintSupported()) throw new Error('اختر طابعة الكاشير من «الطابعات والاسكنر»');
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

/** Cash is going into the drawer outside a sale: open it, when this device is set to. Never blocks the screen. */
export function openDrawerForCashIn() {
  const settings = printerSettings();
  if (!settings.enabled || !settings.drawerOnCashIn) return;
  openDrawer().catch(() => {});
}

/** Draw the receipt the same way the screen shows it, as a picture the printer can take. */
function drawReceipt(sale: ReceiptSale, store: StoreSettings | undefined, paper: 58 | 80) {
  const width = paper === 80 ? 576 : 384;
  const scale = width / 576;
  const margin = Math.round(16 * scale);
  const inner = width - margin * 2;
  const family = getComputedStyle(document.body).fontFamily;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 2200 + sale.items.length * 110 + (sale.returnEntry?.items?.length ?? sale.tookBack?.items?.length ?? 0) * 70;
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

  const totals = receiptTotals(sale, store);
  const money = receiptMoney;

  // Shop name, as large as the paper allows.
  const [shopName, shopNameAr] = receiptHeading(store);
  const nameSize = shopName.length > 6 ? 62 : 84;
  text(shopName.toUpperCase(), width / 2, 'center', nameSize, 900);
  y += px(nameSize + 12);
  if (shopNameAr) {
    text(shopNameAr, width / 2, 'center', 30, 800);
    y += px(42);
  }
  if (store?.address) {
    text(store.address, width / 2, 'center', 20);
    y += px(30);
  }
  y += px(8);

  const qr = (url: string) => {
    const cells = qrMatrix(url);
    const cell = Math.max(2, Math.floor(px(292) / (cells.length + 8)));
    const side = cell * cells.length;
    const startX = Math.round((width - side) / 2);
    y += cell * 4;
    cells.forEach((row, i) => row.forEach((dark, j) => {
      if (dark) context.fillRect(startX + j * cell, y + i * cell, cell, cell);
    }));
    y += side + cell * 4;
  };
  const { reference } = totals;
  const entry = sale.returnEntry;
  if (reference) {
    text(entry ? 'فاتورة مرتجع' : 'فاتورة استبدال', width / 2, 'center', 32, 800);
    y += px(44);
    text(`الفاتورة الأصلية ${reference.number}`, width / 2, 'center', 23, 800);
    y += px(30);
    qr(reference.original);
    context.lineWidth = 2;
    context.strokeRect(left, y, inner, px(90));
    y += px(10);
    text(`تاريخ الشراء الأصلي  \u202A${reference.purchase}\u202C`, width / 2, 'center', 24, 800);
    y += px(36);
    text(`${reference.label}  \u202A${reference.date.stamp}\u202C ${reference.date.half}`, width / 2, 'center', 24, 800);
    y += px(58);
  }
  if (entry) {
    text(`الأصناف المرتجعة (${entry.pieces})`, width / 2, 'center', 25, 800);
    y += px(36);
    if (!entry.items?.length) {
      text('تفاصيل الأصناف غير مسجلة لهذا المرتجع القديم', width / 2, 'center', 19);
      y += px(30);
    }
    for (const item of entry.items ?? []) {
      text(item.name, right, 'right', 23, 700, inner - px(140));
      text(money(item.value), left, 'left', 21, 700, px(136));
      y += px(30);
      text(`${item.color} / ${item.size} × ${item.quantity}`, right, 'right', 20);
      y += px(32);
    }
    if (reference?.detail) {
      text(reference.detail, width / 2, 'center', 22, 700);
      y += px(32);
    }
    row('المبلغ المردود', money(entry.amount), 26, 800);
    if (Number(entry.amount) > 0) row('طريقة الرد', paymentLabels[entry.method]);
  } else {
    // Who, when and how it was paid on the right; the invoice number as bars on the left.
    const metaTop = y;
    const metaRow = (label: string, value: string) => {
      text(label, right, 'right', 21, 700);
      text(value, right - px(96), 'right', 21, 400, inner - px(96) - px(170));
      y += px(32);
    };
    // Kept left-to-right, so the date comes before the time as it does on screen.
    const when = receiptStamp(sale.createdAt);
    metaRow('التاريخ', `${when.half} \u202A${when.stamp}\u202C`);
    metaRow('العميل', totals.customer);
    if (sale.customerPhone) metaRow('الموبايل', sale.customerPhone);
    metaRow('الكاشير', sale.cashier.name);
    if (totals.showPayment) metaRow('الدفع', totals.payment);
    if (sale.seq) {
      const barcode = document.createElement('canvas');
      JsBarcode(barcode, saleNumber(sale.seq), { format: 'CODE128', displayValue: false, margin: 0, width: 1, height: px(46) });
      const barcodeWidth = px(150);
      context.imageSmoothingEnabled = false;
      const keep = y;
      y = metaTop;
      text(saleNumber(sale.seq), left + barcodeWidth / 2, 'center', 18, 600);
      y = keep;
      context.drawImage(barcode, left, metaTop + px(26), barcodeWidth, px(46));
      y = Math.max(y, metaTop + px(80));
    }

    // Lines under a solid black header band with white labels.
    y += px(10);
    const qtyX = left + px(262);
    const priceX = left + px(170);
    const headHeight = px(38);
    context.fillRect(left, y, inner, headHeight);
    context.fillStyle = '#fff';
    y += px(8);
    text('الصنف', right - px(10), 'right', 20, 800);
    text('الكمية', qtyX, 'center', 20, 800);
    text('السعر', priceX, 'center', 20, 800);
    text('الاجمالي', left + px(10), 'left', 20, 800);
    context.fillStyle = '#000';
    y += headHeight - px(8) + px(10);
    for (const item of sale.items) {
      const unit = Number(item.listPrice ?? item.unitPrice);
      text(item.name, right - px(10), 'right', 21, 600, inner - px(320));
      text(String(item.quantity), qtyX, 'center', 21);
      text(lineMoney(unit), priceX, 'center', 21);
      text(lineMoney(unit * item.quantity), left + px(10), 'left', 21, 600);
      y += px(30);
      text(`${item.color} / ${item.size}`, right - px(10), 'right', 17, 400, inner - px(320));
      y += px(28);
      line(1);
      y += px(10);
    }

    // Exchange: the pieces that came back, their value, and where the difference went.
    if (totals.exchange) {
      y += px(6);
      line(2);
      y += px(10);
      text(`استبدال من فاتورة ${totals.exchange.from}`, width / 2, 'center', 22, 800);
      y += px(34);
      for (const piece of totals.exchange.pieces) {
        text(`مرتجع: ${piece.name}`, right - px(10), 'right', 19, 600, inner - px(130));
        text(money(piece.value), left + px(10), 'left', 19, 600);
        y += px(28);
        text(`${piece.color} / ${piece.size} × ${piece.quantity}`, right - px(10), 'right', 17, 400, inner - px(130));
        y += px(28);
      }
      text('قيمة المرتجع', right - px(10), 'right', 20, 700);
      text(money(totals.exchange.credit), left + px(10), 'left', 20, 700);
      y += px(32);
      text(totals.exchange.settle, width / 2, 'center', 22, 800);
      y += px(34);
      line(2);
      y += px(8);
    }

    // The three figures, centred and heavy.
    y += px(10);
    for (const [label, value] of [
      ['إجمالي الفاتورة', totals.listTotal],
      ['الخصم', totals.discount],
      ...(totals.usedCredit > 0 ? ([['رصيد المرتجع', -totals.usedCredit]] as const) : []),
      ['صافي المبلغ', totals.net],
    ] as const) {
      text(`${label} : ${value < 0 ? '− ' : ''}${label === 'الخصم' ? lineMoney(Math.abs(value)) : money(Math.abs(value))}`, width / 2, 'center', 30, 800);
      y += px(44);
    }
    if (totals.change > 0) {
      text(`المدفوع ${money(sale.paid)} — الباقي ${money(totals.change)}`, width / 2, 'center', 19);
      y += px(30);
    }
    if ((sale.pointsEarned ?? 0) > 0) {
      text(`نقاط اتضافت لحسابك: ${sale.pointsEarned}`, width / 2, 'center', 19);
      y += px(30);
    }

    if (Number(sale.vat) > 0) {
      y += px(4);
      line(1, true);
      y += px(10);
      text(`الأسعار شاملة ضريبة القيمة المضافة ${store?.vatPercent ?? ''}% بقيمة ${money(sale.vat)}`, width / 2, 'center', 17);
      y += px(26);
      if (store?.taxNumber) {
        text(`رقم التسجيل الضريبي ${store.taxNumber}`, width / 2, 'center', 17);
        y += px(26);
      }
    }

  }
  y += px(12);
  text(totals.phone, width / 2, 'center', 27, 800);
  y += px(44);
  if (reference || totals.socialUrl) {
    text(reference ? 'تفاصيل المرتجع' : totals.socialLabel, width / 2, 'center', 28, 800);
    y += px(42);
    qr(reference?.returned ?? totals.socialUrl);
  }
  if (!sale.seq) {
    text('الرقم هيتسجّل أول ما الجهاز يتصل بالسيرفر', width / 2, 'center', 18, 600);
    y += px(30);
  }

  y += px(6);
  text(totals.policy, width / 2, 'center', 21, 700);
  y += px(34);
  text(MADAR_SIGNATURE, width / 2, 'center', 15);
  y += px(30);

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

/**
 * Print the receipt on screen through the browser's dialog.
 * The page length is left to the printer's driver: asking for a page as long as the receipt was tried, and a driver
 * that does not take custom lengths centres the short page on its own long one, leaving blank paper above and below.
 * A roll cut right after the last line needs the direct print (the print helper or a serial port) instead.
 */
export function printRoll() {
  window.print();
}
