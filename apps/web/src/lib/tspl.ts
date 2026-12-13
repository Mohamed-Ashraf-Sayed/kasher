/**
 * TSPL bytes for label printers (Xprinter, TSC, Gprinter and the like). Pure functions, no browser APIs.
 *
 * The sticker's size and the gap between stickers travel with the job, so the roll is set up here
 * and not in the printer's Windows driver. The sticker itself is sent as a picture, like the receipt,
 * because these printers have no dependable Arabic font.
 */
import { concat, type MonoImage } from './escpos';

/** Dots per millimetre of a 203 dpi head, the kind every common sticker printer has. */
export const DOTS_PER_MM = 8;

export interface LabelStock {
  /** Sticker size in millimetres, as it sits on the roll: width across the roll, height along the feed. */
  width: number;
  height: number;
  /** Backing paper between two stickers, in millimetres. */
  gap: number;
  /** Turn the print half a turn, for a roll loaded the other way round. */
  flip?: boolean;
}

const ascii = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0) & 0x7f);
const mm = (value: number) => String(Math.round(value * 10) / 10);

/** The picture as TSPL wants it: one bit per dot, most significant first, and a set bit means paper left white. */
export function bitmapRows(image: MonoImage) {
  const bytesPerRow = Math.ceil(image.width / 8);
  const data = new Uint8Array(bytesPerRow * image.height).fill(0xff);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.dots[y * image.width + x]) data[y * bytesPerRow + (x >> 3)] &= ~(0x80 >> (x & 7));
    }
  }
  return { bytesPerRow, data };
}

/** One sticker design, printed `copies` times. */
export function labelJob(image: MonoImage, stock: LabelStock, copies = 1): Uint8Array {
  const { bytesPerRow, data } = bitmapRows(image);
  const count = Math.max(1, Math.floor(copies));
  return concat([
    ascii(
      [
        `SIZE ${mm(stock.width)} mm,${mm(stock.height)} mm`,
        `GAP ${mm(stock.gap)} mm,0 mm`,
        `DIRECTION ${stock.flip ? 0 : 1},0`,
        'REFERENCE 0,0',
        'SET TEAR ON',
        'CLS',
        `BITMAP 0,0,${bytesPerRow},${image.height},0,`,
      ].join('\r\n'),
    ),
    data,
    ascii(`\r\nPRINT 1,${count}\r\n`),
  ]);
}
