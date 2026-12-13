'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { Printer } from 'lucide-react';
import { num, sum } from '@/lib/format';
import type { Product, Variant } from '@/lib/types';
import { Button, Select, Swatch, cx, useToast } from './ui';
import { printLabelsDirect, type LabelPiece } from '@/lib/label-print';
import { sortSizes } from './matrix';
import { labelDefaults, labelDimensions, labelPresets, labelSettings, saveLabelSettings, type LabelSettings } from '@/lib/devices';

const MAX_LABELS = 600;

function Barcode({ value }: { value: string }) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!svg.current) return;
    JsBarcode(svg.current, value, { format: 'CODE128', displayValue: false, margin: 0, width: 2, height: 40 });
    // Let the bars stretch to whatever room the label gives them.
    svg.current.setAttribute('width', '100%');
    svg.current.setAttribute('height', '100%');
    svg.current.setAttribute('preserveAspectRatio', 'none');
  }, [value]);
  return <svg ref={svg} aria-hidden />;
}

/** Price the way it is printed on the shop's tags: two decimals, then L.E. */
const tagPrice = (value: number | string) => `${Number(value).toFixed(2)} L.E`;

/**
 * One hang-tag sticker, sized in millimetres so the printout matches the roll.
 * Shop name on top, the model under it, the bars across the full width, then the code in a black box
 * beside the colour and size, and the price along the bottom.
 */
export function TagLabel({ product, variant, settings }: { product: Pick<Product, 'name' | 'price'> & { modelCode?: string; salePrice?: string | null }; variant: Pick<Variant, 'barcode' | 'sku' | 'color' | 'size' | 'price'>; settings: LabelSettings }) {
  const { width, height } = labelDimensions(settings);
  const code = variant.barcode ?? variant.sku;
  const compact = height < 30;
  // A narrow roll: the code box gives way so the colour and size stay readable.
  const narrow = width < 40;
  const small = compact ? '6pt' : '7pt';
  const list = variant.price ?? product.price;
  // A size with a price of its own is not part of the model's offer.
  const offer = variant.price == null && product.salePrice != null && Number(product.salePrice) < Number(product.price) ? product.salePrice : null;
  return (
    <div
      dir="rtl"
      className="tag-label flex flex-col overflow-hidden bg-white text-black"
      style={{ width: `${width}mm`, height: `${height}mm`, padding: '1.2mm 2mm 1mm', fontFamily: 'var(--font-display)', lineHeight: 1.15 }}
    >
      {/* The nudge moves the print, never the sticker's own edges. */}
      <div className="flex min-h-0 flex-1 flex-col" style={{ transform: `translate(${-settings.offsetX}mm, ${settings.offsetY}mm)` }}>
        {settings.showBrand && (
          <p dir="ltr" className="truncate text-center" style={{ fontSize: compact ? '8.5pt' : '10pt', fontWeight: 900, letterSpacing: '0.04em' }}>
            {settings.brand}
          </p>
        )}
        {settings.showName && (
          <p className="truncate text-center" style={{ fontSize: small }}>
            {product.name}
            {product.modelCode ? <>{' '}<bdo dir="ltr">{product.modelCode}</bdo></> : null}
          </p>
        )}
        <div className="min-h-0 flex-1" style={{ marginTop: '0.5mm', paddingLeft: PRICE_INSET }}>
          <Barcode value={code} />
        </div>
        <div className="flex items-start justify-between" style={{ marginTop: '0.5mm', gap: narrow ? '1mm' : '2mm', paddingLeft: PRICE_INSET }}>
          <div className="min-w-0" style={{ fontSize: small }}>
            {settings.showColor && <p className="truncate">اللون: {variant.color}</p>}
            <p className="truncate">
              المقاس: <bdo dir="ltr" style={{ fontWeight: 700 }}>{variant.size}</bdo>
            </p>
          </div>
          <span dir="ltr" className="shrink-0 bg-black text-white" style={narrow ? { fontSize: '6pt', fontWeight: 700, padding: '0.2mm 0.8mm' } : { fontSize: compact ? '7pt' : '8pt', fontWeight: 700, padding: '0.3mm 2mm', letterSpacing: '0.06em' }}>
            {code}
          </span>
        </div>
        {settings.showPrice &&
          (offer !== null ? (
            // On offer: the old price stays readable under a thin line, the new one beside it.
            <p dir="ltr" className="flex items-baseline justify-start" style={{ gap: '2mm', marginTop: '0.2mm', paddingLeft: PRICE_INSET }}>
              <span style={{ fontSize: compact ? '8.5pt' : '10pt', fontWeight: 800 }}>{tagPrice(offer)}</span>
              <span style={{ fontSize: compact ? '6.5pt' : '7.5pt', textDecoration: 'line-through', textDecorationThickness: '0.2mm' }}>{tagPrice(list).replace(' L.E', '')}</span>
            </p>
          ) : (
            <p dir="ltr" className="text-left" style={{ fontSize: compact ? '8.5pt' : '10pt', fontWeight: 700, marginTop: '0.2mm', paddingLeft: PRICE_INSET }}>
              {tagPrice(list)}
            </p>
          ))}
      </div>
    </div>
  );
}

/** The bars, the code under them and the price stand in from the sticker's left edge, clear of the strip a sticker printer tends to clip. */
const PRICE_INSET = '3mm';

/** Send whatever is in the label sheet to the printer: one sticker per page. */
export function printLabelSheet() {
  document.body.classList.add('printing-labels');
  const done = () => {
    document.body.classList.remove('printing-labels');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

/**
 * Print stickers the way this device is set up: straight to the sticker printer chosen by name,
 * or through the browser's dialog when none is chosen.
 */
export function usePrintLabels() {
  const notify = useToast();
  const [busy, setBusy] = useState(false);
  async function print(pieces: LabelPiece[], settings: LabelSettings) {
    if (!settings.printerName) return printLabelSheet();
    setBusy(true);
    try {
      await printLabelsDirect(pieces, settings);
      notify(`أُرسل ${num(sum(pieces, (piece) => piece.count))} تيكت إلى الطابعة`);
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : 'الطابعة لا ترد', 'error');
    } finally {
      setBusy(false);
    }
  }
  return { print, busy };
}

/** The off-screen sheet the printer reads. Its page size is the sticker's size. */
export function LabelSheet({ settings, children }: { settings: LabelSettings; children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const { width, height } = labelDimensions(settings);
  const tall = settings.turn === 'right' || settings.turn === 'left';
  return createPortal(
    <div id="label-sheet">
      <style>
        {settings.pageFrom === 'system' ? `@page { size: ${tall ? `${height}mm ${width}mm` : `${width}mm ${height}mm`}; margin: 0; }` : '@page { margin: 0; }'}
        {/* A quarter turn: the sticker still starts at the page's corner, and takes its length in the page's height. */}
        {settings.turn === 'right' && `@media print { body.printing-labels .tag-label { transform: translateX(${height}mm) rotate(90deg); transform-origin: top left; margin-bottom: ${width - height}mm; } }`}
        {settings.turn === 'left' && `@media print { body.printing-labels .tag-label { transform: translateY(${width}mm) rotate(-90deg); transform-origin: top left; margin-bottom: ${width - height}mm; } }`}
        {/* A hair shorter than the sticker on paper: a driver's printable area is often a fraction under the stock, and a sticker
            that does not fit runs onto a second page, which comes out as an empty sticker. */}
        {!tall && `@media print { body.printing-labels .tag-label { height: ${height - 1}mm !important; } }`}
        {tall && `@media print { body.printing-labels .tag-label { width: ${width - 1}mm !important; } }`}
        {settings.turn === 'flip' && '@media print { body.printing-labels .tag-label { transform: rotate(180deg); } }'}
      </style>
      {children}
    </div>,
    document.body,
  );
}

/** The sticker size picker, shared by the model screen and the device setup. */
export function LabelSizeSelect({ settings, onChange }: { settings: LabelSettings; onChange: (patch: Partial<LabelSettings>) => void }) {
  return (
    <Select
      value={settings.size}
      disabled={settings.locked}
      title={settings.locked ? 'المقاس مقفول من «الطابعات والاسكنر»' : undefined}
      onChange={(event) => {
        const size = event.target.value as LabelSettings['size'];
        // The numbers follow the chosen size, so «مقاس تاني» starts from what is on the roll now.
        onChange(size === 'custom' ? { size, ...labelDimensions(settings) } : { size, width: labelPresets[size].width, height: labelPresets[size].height });
      }}
    >
      {Object.entries(labelPresets).map(([key, option]) => (
        <option key={key} value={key}>
          {option.label}
        </option>
      ))}
      <option value="custom">مقاس تاني</option>
    </Select>
  );
}

type LabelProduct = Pick<Product, 'name' | 'price'> & { modelCode?: string };
type LabelVariant = Pick<Variant, 'barcode' | 'sku' | 'color' | 'colorHex' | 'size' | 'price'>;

export interface LabelLine {
  id: string;
  product: LabelProduct;
  variant: LabelVariant;
}

interface LabelRunProps {
  lines: LabelLine[];
  /** One-click ways to fill the quantities; the first one is what the screen opens with. */
  presets: { label: string; pick: (line: LabelLine) => number }[];
  /** Show the model's name on each row (when the list mixes models). */
  showModel?: boolean;
}

/** Choose how many tags to print for each piece, then send them to the label printer. */
export function LabelRun({ lines, presets, showModel }: LabelRunProps) {
  const [settings, setSettings] = useState<LabelSettings>(labelDefaults);
  const [quantities, setQuantities] = useState<Record<string, number>>(() => Object.fromEntries(lines.map((line) => [line.id, Math.max(0, presets[0].pick(line))])));

  useEffect(() => setSettings(labelSettings()), []);
  const printer = usePrintLabels();

  function update(patch: Partial<LabelSettings>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveLabelSettings(next);
  }

  const setAll = (pick: (line: LabelLine) => number) => setQuantities(Object.fromEntries(lines.map((line) => [line.id, Math.max(0, pick(line))])));

  const total = sum(lines, (line) => quantities[line.id] ?? 0);
  const tooMany = total > MAX_LABELS;
  const sample = lines.find((line) => (quantities[line.id] ?? 0) > 0) ?? lines[0];

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {presets.map((preset) => (
            <Button key={preset.label} size="sm" onClick={() => setAll(preset.pick)}>
              {preset.label}
            </Button>
          ))}
          <Button size="sm" variant="quiet" onClick={() => setAll(() => 0)}>
            صفّر الكل
          </Button>
        </div>
        <ul className="max-h-[46vh] divide-y divide-line overflow-y-auto rounded-tag border border-line">
          {lines.map(({ id, product, variant }) => (
            <li key={id} className="flex items-center gap-3 px-3 py-2">
              <Swatch hex={variant.colorHex} size={14} />
              <span className="min-w-0 flex-1 truncate">
                {showModel && <span className="font-medium">{product.name} — </span>}
                {variant.color}
              </span>
              <span dir="ltr" className="num w-12 rounded-tag bg-canvas px-1.5 text-center text-sm">{variant.size}</span>
              <span dir="ltr" className="num hidden w-24 text-sm text-muted sm:block">{variant.barcode ?? variant.sku}</span>
              <input
                type="number"
                min={0}
                inputMode="numeric"
                aria-label={`عدد التيكت: ${showModel ? `${product.name} ` : ''}${variant.color} مقاس ${variant.size}`}
                value={quantities[id] ?? 0}
                onFocus={(event) => event.target.select()}
                onChange={(event) => setQuantities({ ...quantities, [id]: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                className="num h-9 w-16 rounded-tag border border-line bg-surface text-center focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="md:w-64">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">مقاس التيكت</span>
          <LabelSizeSelect settings={settings} onChange={update} />
        </label>
        <div className="mt-4 flex justify-center overflow-hidden rounded-tag bg-canvas px-4 py-6">
          <div className="shadow-lift" style={{ zoom: Math.min(1.25, 58 / labelDimensions(settings).width) }}>
            {sample && <TagLabel product={sample.product} variant={sample.variant} settings={settings} />}
          </div>
        </div>
        <Button variant="primary" size="lg" className="mt-4 w-full" disabled={total === 0 || tooMany} busy={printer.busy} onClick={() => printer.print(lines.map((line) => ({ product: line.product, variant: line.variant, count: quantities[line.id] ?? 0 })), settings)}>
          <Printer className="size-5" aria-hidden />
          {total === 0 ? 'اطبع التيكت' : `اطبع ${num(total)} تيكت`}
        </Button>
        <p className={cx('mt-2 text-sm', tooMany ? 'text-selvedge' : 'text-muted')}>
          {tooMany
            ? `أقصى عدد في المرة ${MAX_LABELS} تيكت. قلّل الكميات واطبع على مرتين.`
            : settings.printerName
              ? `الطباعة مباشرة على «${settings.printerName}». المقاس والفاصل من «الطابعات والاسكنر».`
              : 'في نافذة الطباعة اختار طابعة الاستيكر، وخلّي الهوامش «بدون». باقي إعدادات التيكت من «الطابعات والاسكنر».'}
        </p>
      </div>

      <LabelSheet settings={settings}>
        {lines.flatMap((line) =>
          Array.from({ length: tooMany ? 0 : (quantities[line.id] ?? 0) }, (_, index) => (
            <TagLabel key={`${line.id}-${index}`} product={line.product} variant={line.variant} settings={settings} />
          )),
        )}
      </LabelSheet>
    </div>
  );
}

/** Tags for one model: by default one for every piece on the shelf. */
export function LabelPrinter({ product }: { product: Product }) {
  const colors = [...new Set(product.variants.map((variant) => variant.color))];
  const sizeOrder = sortSizes([...new Set(product.variants.map((variant) => variant.size))]);
  const ordered = colors.flatMap((color) =>
    sizeOrder.flatMap((variantSize) => product.variants.filter((variant) => variant.color === color && variant.size === variantSize)),
  );
  const stock = new Map(ordered.map((variant) => [variant.id, variant.quantity]));
  return (
    <LabelRun
      lines={ordered.map((variant) => ({ id: variant.id, product, variant }))}
      presets={[
        { label: 'تيكت لكل قطعة في المخزن', pick: (line) => stock.get(line.id) ?? 0 },
        { label: 'واحد لكل مقاس', pick: () => 1 },
      ]}
    />
  );
}
