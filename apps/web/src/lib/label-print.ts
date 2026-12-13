import JsBarcode from 'jsbarcode';
import { agentPrint } from './agent';
import { labelDimensions, type LabelSettings } from './devices';
import { concat, toMono, type MonoImage } from './escpos';
import type { Product, Variant } from './types';
import { DOTS_PER_MM, labelJob } from './tspl';

/** What one sticker says. The same fields the on-screen sticker takes. */
export interface LabelPiece {
  product: Pick<Product, 'name' | 'price'> & { modelCode?: string; salePrice?: string | null };
  variant: Pick<Variant, 'barcode' | 'sku' | 'color' | 'size' | 'price'>;
  count: number;
}

const tagPrice = (value: number | string) => `${Number(value).toFixed(2)} L.E`;

/**
 * Draw one sticker at the printer's own resolution, laid out like the sticker on screen:
 * shop name, model, bars across the width, then colour and size beside the code, and the price along the bottom.
 */
function drawLabel({ product, variant }: LabelPiece, settings: LabelSettings) {
  const { width: widthMm, height: heightMm } = labelDimensions(settings);
  const width = Math.round(widthMm * DOTS_PER_MM);
  const height = Math.round(heightMm * DOTS_PER_MM);
  const compact = heightMm < 30;
  const family = getComputedStyle(document.body).fontFamily;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#000';
  context.textBaseline = 'top';
  // The nudge moves the print on the sticker, in millimetres.
  context.translate(Math.round(settings.offsetX * DOTS_PER_MM), Math.round(settings.offsetY * DOTS_PER_MM));

  const padX = 2 * DOTS_PER_MM;
  const left = padX;
  const right = width - padX;
  const inner = right - left;
  /** Points to dots at 203 dpi. */
  const pt = (points: number) => Math.round((points * 203) / 72);
  const text = (value: string, x: number, y: number, align: CanvasTextAlign, size: number, weight: number, direction: CanvasDirection = 'rtl', maxWidth = inner) => {
    context.font = `${weight} ${size}px ${family}`;
    context.textAlign = align;
    context.direction = direction;
    context.fillText(value, x, y, maxWidth);
  };

  const brandSize = pt(compact ? 8.5 : 10);
  const small = pt(compact ? 6 : 7);
  const line = (size: number) => Math.round(size * 1.18);
  let top = Math.round(1.2 * DOTS_PER_MM);
  if (settings.showBrand && settings.brand.trim()) {
    text(settings.brand.trim(), width / 2, top, 'center', brandSize, 900, 'ltr');
    top += line(brandSize);
  }
  if (settings.showName) {
    text(`${product.name}${product.modelCode ? ` ${product.modelCode}` : ''}`, width / 2, top, 'center', small, 500);
    top += line(small);
  }

  // From the bottom up: price, then the code box beside colour and size.
  let bottom = height - Math.round(1 * DOTS_PER_MM);
  if (settings.showPrice) {
    const list = variant.price ?? product.price;
    const offer = variant.price == null && product.salePrice != null && Number(product.salePrice) < Number(product.price) ? product.salePrice : null;
    bottom -= line(brandSize);
    const priceLeft = left + 3 * DOTS_PER_MM;
    text(tagPrice(offer ?? list), priceLeft, bottom, 'left', brandSize, 800, 'ltr');
    if (offer !== null) {
      context.font = `800 ${brandSize}px ${family}`;
      const taken = context.measureText(tagPrice(offer)).width + 2 * DOTS_PER_MM;
      const old = Number(list).toFixed(2);
      text(old, priceLeft + taken, bottom + (brandSize - small), 'left', small, 500, 'ltr');
      context.fillRect(priceLeft + taken, bottom + (brandSize - small) + Math.round(small / 2), Math.ceil(context.measureText(old).width), 2);
    }
  }
  const code = variant.barcode ?? variant.sku;
  const details = settings.showColor ? 2 : 1;
  bottom -= line(small) * details + 2;
  const detailsTop = bottom;
  if (settings.showColor) text(`اللون: ${variant.color}`, right, detailsTop, 'right', small, 500, 'rtl', inner / 2);
  text(`المقاس: ${variant.size}`, right, detailsTop + line(small) * (details - 1), 'right', small, 700, 'rtl', inner / 2);
  const codeSize = pt(compact ? 7 : 8);
  context.font = `700 ${codeSize}px ${family}`;
  const boxWidth = Math.min(inner / 2, Math.ceil(context.measureText(code).width) + 4 * DOTS_PER_MM);
  const boxHeight = codeSize + 6;
  const inset = 3 * DOTS_PER_MM;
  context.fillRect(left + inset, detailsTop, boxWidth, boxHeight);
  context.fillStyle = '#fff';
  text(code, left + inset + boxWidth / 2, detailsTop + 3, 'center', codeSize, 700, 'ltr', boxWidth - 8);
  context.fillStyle = '#000';

  // The bars take the room that is left, in whole dots per bar so a scanner reads them cleanly.
  const barsTop = top + 4;
  const barsHeight = Math.max(4 * DOTS_PER_MM, detailsTop - 6 - barsTop);
  const bars = document.createElement('canvas');
  let module = 4;
  do {
    JsBarcode(bars, code, { format: 'CODE128', displayValue: false, margin: 0, width: module, height: barsHeight });
    module -= 1;
  } while (bars.width > inner - inset && module >= 1);
  const barsWidth = Math.min(bars.width, inner - inset);
  context.drawImage(bars, left + inset + Math.round((inner - inset - barsWidth) / 2), barsTop, barsWidth, barsHeight);

  context.setTransform(1, 0, 0, 1, 0, 0);
  return toMono(context.getImageData(0, 0, width, height).data, width, height);
}

/** The picture turned a quarter clockwise. */
function quarterTurn(image: MonoImage): MonoImage {
  const dots = new Uint8Array(image.dots.length);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) dots[x * image.height + (image.height - 1 - y)] = image.dots[y * image.width + x] ? 1 : 0;
  }
  return { width: image.height, height: image.width, dots };
}

/** Send the stickers straight to the sticker printer chosen on this device. */
export async function printLabelsDirect(pieces: LabelPiece[], settings: LabelSettings) {
  await document.fonts.ready;
  const { width, height } = labelDimensions(settings);
  const turns = { wide: 0, right: 1, flip: 2, left: 3 }[settings.turn] ?? 0;
  const tall = turns % 2 === 1;
  const turned = (image: MonoImage) => {
    for (let count = 0; count < turns; count++) image = quarterTurn(image);
    return image;
  };
  const stock = { width: tall ? height : width, height: tall ? width : height, gap: Math.min(10, Math.max(0, Number(settings.gap) || 0)), flip: settings.flip };
  const jobs = pieces.filter((piece) => piece.count > 0).map((piece) => labelJob(turned(drawLabel(piece, settings)), stock, piece.count));
  // In batches, each well under what one request may carry.
  let batch: Uint8Array[] = [];
  let size = 0;
  for (const job of jobs) {
    if (batch.length > 0 && size + job.length > 900_000) {
      await agentPrint(settings.printerName, concat(batch));
      batch = [];
      size = 0;
    }
    batch.push(job);
    size += job.length;
  }
  if (batch.length > 0) await agentPrint(settings.printerName, concat(batch));
}
