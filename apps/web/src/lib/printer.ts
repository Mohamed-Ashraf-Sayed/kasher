import { OPEN_DRAWER, receiptJob, toMono } from './escpos';
import { formatDateTime, num, paymentLabels, saleNumber } from './format';
import type { Sale, StoreSettings } from './types';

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
}

const defaults: PrinterSettings = { enabled: false, paper: 80, baudRate: 9600, autoPrint: true, openDrawer: true };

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
  if (!port) throw new Error('الطابعة مش متوصّلة — اختارها من صفحة الوردية');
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

type ReceiptSale = Pick<Sale, 'seq' | 'createdAt' | 'items' | 'discount' | 'couponCode' | 'exchangeCredit' | 'total' | 'vat' | 'paid' | 'paymentMethod'> & { cashier: { name: string } };

/** Draw the receipt the same way the screen shows it, as a picture the printer can take. */
function drawReceipt(sale: ReceiptSale, store: StoreSettings | undefined, paper: 58 | 80) {
  const width = paper === 80 ? 576 : 384;
  const margin = 12;
  const family = getComputedStyle(document.body).fontFamily;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 420 + sale.items.length * 64;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  context.direction = 'rtl';
  context.textBaseline = 'top';
  let y = margin;

  const text = (value: string, x: number, align: CanvasTextAlign, size: number, weight = 400) => {
    context.font = `${weight} ${size}px ${family}`;
    context.textAlign = align;
    context.fillText(value, x, y, width - margin * 2);
  };
  const row = (label: string, value: string, size = 22, weight = 400) => {
    text(label, width - margin, 'right', size, weight);
    text(value, margin, 'left', size, weight);
    y += size + 10;
  };
  const rule = () => {
    context.setLineDash([6, 6]);
    context.beginPath();
    context.moveTo(margin, y + 4);
    context.lineTo(width - margin, y + 4);
    context.stroke();
    y += 16;
  };

  text(store?.name || 'VERO', width / 2, 'center', 40, 700);
  y += 52;
  text(`${sale.seq ? saleNumber(sale.seq) : 'فاتورة مؤقتة'}   ${formatDateTime(sale.createdAt)}`, width / 2, 'center', 20);
  y += 32;
  rule();
  for (const item of sale.items) {
    row(item.name, num(Number(item.unitPrice) * item.quantity), 22, 600);
    text(`${item.color} / ${item.size} × ${item.quantity}`, width - margin, 'right', 18);
    y += 30;
  }
  rule();
  if (Number(sale.discount) > 0) row(`خصم${sale.couponCode ? ` (${sale.couponCode})` : ''}`, `- ${num(sale.discount)}`);
  if (Number(sale.exchangeCredit) > 0) row('رصيد استبدال', `- ${num(sale.exchangeCredit)}`);
  row('الإجمالي', `${num(sale.total)} ج.م`, 30, 700);
  row(paymentLabels[sale.paymentMethod], num(sale.paid));
  const change = Number(sale.paid) - Number(sale.total);
  if (change > 0) row('الباقي', num(change));
  if (Number(sale.vat) > 0) {
    rule();
    text(`شامل ضريبة القيمة المضافة ${store?.vatPercent ?? ''}%: ${num(sale.vat)}`, width / 2, 'center', 18);
    y += 26;
    if (store?.taxNumber) {
      text(`رقم التسجيل الضريبي ${store.taxNumber}`, width / 2, 'center', 18);
      y += 26;
    }
  }
  rule();
  text(`الكاشير: ${sale.cashier.name}`, width / 2, 'center', 18);
  y += 30;

  const height = Math.min(canvas.height, y + margin);
  return toMono(context.getImageData(0, 0, width, height).data, width, height);
}

/** Print a receipt straight to the thermal printer; with `kickDrawer`, the drawer opens first. */
export async function printReceipt(sale: ReceiptSale, store: StoreSettings | undefined, kickDrawer: boolean) {
  await document.fonts.ready;
  const image = drawReceipt(sale, store, printerSettings().paper);
  await send(receiptJob(image, { openDrawer: kickDrawer }));
}
