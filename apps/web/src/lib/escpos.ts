/**
 * ESC/POS bytes for thermal receipt printers. Pure functions, no browser APIs,
 * so the encoding can be unit-tested.
 *
 * Receipts are sent as a picture, not as text: thermal printers have no reliable
 * Arabic code page, and a raster image prints exactly what the screen font draws.
 */

const ESC = 0x1b;
const GS = 0x1d;

export const INIT = Uint8Array.of(ESC, 0x40);
/** Feed a few lines, then cut (partial cut where the printer supports it). */
export const FEED_AND_CUT = Uint8Array.of(ESC, 0x64, 4, GS, 0x56, 66, 0);
/** Pulse pin 2 of the drawer port: opens a cash drawer plugged into the printer. */
export const OPEN_DRAWER = Uint8Array.of(ESC, 0x70, 0, 25, 250);

export interface MonoImage {
  width: number;
  height: number;
  /** One entry per pixel, row by row: true prints a dot. */
  dots: boolean[] | Uint8Array;
}

/** RGBA pixels (as from a canvas) to black/white: dark and opaque pixels print. */
export function toMono(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, threshold = 160): MonoImage {
  const dots = new Uint8Array(width * height);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const offset = pixel * 4;
    const luminance = 0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2];
    dots[pixel] = rgba[offset + 3] > 127 && luminance < threshold ? 1 : 0;
  }
  return { width, height, dots };
}

/**
 * GS v 0 raster command. The image is sent in bands so a slow serial printer's
 * buffer is never asked to hold the whole receipt at once.
 */
export function raster(image: MonoImage, bandHeight = 96): Uint8Array {
  const bytesPerRow = Math.ceil(image.width / 8);
  const chunks: Uint8Array[] = [];
  for (let top = 0; top < image.height; top += bandHeight) {
    const rows = Math.min(bandHeight, image.height - top);
    const band = new Uint8Array(8 + bytesPerRow * rows);
    band.set([GS, 0x76, 0x30, 0, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8]);
    for (let row = 0; row < rows; row++) {
      for (let x = 0; x < image.width; x++) {
        if (image.dots[(top + row) * image.width + x]) band[8 + row * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    chunks.push(band);
  }
  return concat(chunks);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** A whole print job: reset, picture, cut, and optionally kick the drawer first. */
export const receiptJob = (image: MonoImage, options: { openDrawer?: boolean } = {}) =>
  concat([INIT, ...(options.openDrawer ? [OPEN_DRAWER] : []), raster(image), FEED_AND_CUT]);
