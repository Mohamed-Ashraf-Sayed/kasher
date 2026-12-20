/**
 * Per-device setup of the sticker printer and the barcode scanner.
 * Like the receipt printer, these belong to the computer on the counter, not to the account,
 * so they live in this browser's storage. Pure helpers here are unit-tested.
 */

export const labelPresets = {
  '50x25': { width: 50, height: 25, label: '50 × 25 مم' },
  '50x30': { width: 50, height: 30, label: '50 × 30 مم' },
  '40x25': { width: 40, height: 25, label: '40 × 25 مم' },
  '38x25': { width: 38, height: 25, label: '38 × 25 مم' },
} as const;

export type LabelPreset = keyof typeof labelPresets;

export interface LabelSettings {
  size: LabelPreset | 'custom';
  /** Used when size is 'custom', in millimetres. */
  width: number;
  height: number;
  /** Shop name printed at the top of the sticker. */
  brand: string;
  showBrand: boolean;
  showPrice: boolean;
  showName: boolean;
  showColor: boolean;
  /** Nudge the print on the sticker, in millimetres, when the roll is not centred. */
  offsetX: number;
  offsetY: number;
  /**
   * Who tells the printer the page size. 'printer': the stock defined in the printer's own driver, and the browser
   * prints upright on it. 'system': the page size is sent with the job; on Windows label drivers a sticker wider
   * than it is tall is then taken as a landscape page and comes out turned across two stickers.
   */
  pageFrom: 'printer' | 'system';
  /** How the sticker lies on the paper: as drawn, turned a quarter to the right or to the left, or upside down. */
  turn: 'wide' | 'right' | 'left' | 'flip';
  /** Set once the stickers come out right: the fields stay as they are until a manager opens them again. */
  locked: boolean;
  /** The sticker printer's name in Windows. When set, stickers go straight to it through the print helper. */
  printerName: string;
  /** Backing paper between two stickers, in millimetres (direct print only). */
  gap: number;
  /** Turn the print half a turn, for a roll loaded the other way round (direct print only). */
  flip: boolean;
}

export const labelDefaults: LabelSettings = {
  // The roll the shop bought.
  size: '50x25',
  width: 50,
  height: 25,
  brand: 'VERO',
  showBrand: true,
  showPrice: true,
  showName: true,
  showColor: true,
  offsetX: 0,
  offsetY: 0,
  pageFrom: 'printer',
  turn: 'wide',
  locked: false,
  printerName: '',
  gap: 3,
  flip: false,
};

export interface ScannerSettings {
  /** The key the scanner sends after the code. */
  suffix: 'enter' | 'tab';
  /** Characters some scanners add before or after the code; removed before looking the piece up. */
  stripPrefix: string;
  stripSuffix: string;
  /** Shorter reads are ignored as noise. */
  minLength: number;
  /** Take a scan even when the cursor is not in the search box. */
  captureAnywhere: boolean;
}

export const scannerDefaults: ScannerSettings = { suffix: 'enter', stripPrefix: '', stripSuffix: '', minLength: 4, captureAnywhere: true };

const LABEL_KEY = 'vero.labels';
const SCANNER_KEY = 'vero.scanner';
/** Where the sticker size was kept before the other label settings existed. */
const OLD_SIZE_KEY = 'vero.labelSize';

function read<T extends object>(key: string, defaults: T): T {
  try {
    return { ...defaults, ...JSON.parse(window.localStorage.getItem(key) ?? '{}') };
  } catch {
    return defaults;
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private window); the settings then last until the page closes.
  }
}

export function labelSettings(): LabelSettings {
  const saved = read(LABEL_KEY, labelDefaults);
  // Stickers set up under the shop's earlier name follow the rename.
  if (/^FERO(?: STORE)?$/i.test(saved.brand)) saved.brand = labelDefaults.brand;
  // The first version of this setting called a quarter turn «tall».
  if ((saved.turn as string) === 'tall') saved.turn = 'right';
  try {
    const old = window.localStorage.getItem(OLD_SIZE_KEY);
    if (!window.localStorage.getItem(LABEL_KEY) && old && old in labelPresets) saved.size = old as LabelPreset;
  } catch {}
  return saved;
}
export const saveLabelSettings = (settings: LabelSettings) => write(LABEL_KEY, settings);

export const scannerSettings = (): ScannerSettings => read(SCANNER_KEY, scannerDefaults);
export const saveScannerSettings = (settings: ScannerSettings) => write(SCANNER_KEY, settings);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Number.isFinite(value) ? value : low));

/** The sticker's real size in millimetres, whichever way it was chosen. */
export function labelDimensions(settings: Pick<LabelSettings, 'size' | 'width' | 'height'>) {
  if (settings.size !== 'custom') return { width: labelPresets[settings.size].width, height: labelPresets[settings.size].height };
  return { width: clamp(settings.width, 20, 110), height: clamp(settings.height, 15, 80) };
}

/** A raw read from the scanner, with the configured extra characters taken off. */
export function cleanScan(raw: string, settings: Pick<ScannerSettings, 'stripPrefix' | 'stripSuffix'> = scannerDefaults) {
  let code = raw.trim();
  if (settings.stripPrefix && code.startsWith(settings.stripPrefix)) code = code.slice(settings.stripPrefix.length);
  if (settings.stripSuffix && code.endsWith(settings.stripSuffix)) code = code.slice(0, -settings.stripSuffix.length);
  return code.trim();
}

/** Is this the key the scanner ends a code with? */
export const isScanEnd = (key: string, settings: Pick<ScannerSettings, 'suffix'> = scannerDefaults) =>
  key === 'Enter' || (settings.suffix === 'tab' && key === 'Tab');

/** Keys closer together than this came from a scanner, not from fingers. */
export const SCANNER_KEY_GAP_MS = 45;

export interface KeyStroke {
  key: string;
  at: number;
}

/**
 * Collects keystrokes into scans. Feed it every key press; it answers with a code
 * when a fast burst ends with the scanner's end key, and with null otherwise.
 * Typing by hand never completes a scan: the gaps between keys are too long.
 */
export function createScanReader(settings: Pick<ScannerSettings, 'suffix' | 'stripPrefix' | 'stripSuffix' | 'minLength'>) {
  let strokes: KeyStroke[] = [];
  return (stroke: KeyStroke): string | null => {
    const previous = strokes[strokes.length - 1];
    if (previous && stroke.at - previous.at > SCANNER_KEY_GAP_MS) strokes = [];
    if (isScanEnd(stroke.key, settings)) {
      const code = cleanScan(strokes.map((entry) => entry.key).join(''), settings);
      const complete = strokes.length >= 3 && code.length >= settings.minLength;
      strokes = [];
      return complete ? code : null;
    }
    if (stroke.key.length === 1) strokes.push(stroke);
    return null;
  };
}
