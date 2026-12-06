'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { Printer } from 'lucide-react';
import { num, sum } from '@/lib/format';
import type { Product, Variant } from '@/lib/types';
import { Button, Select, Swatch, cx } from './ui';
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

/** One hang-tag sticker. Sized in millimetres so the printout matches the roll. */
export function TagLabel({ product, variant, settings }: { product: Pick<Product, 'name' | 'price'>; variant: Pick<Variant, 'barcode' | 'sku' | 'color' | 'size' | 'price'>; settings: LabelSettings }) {
  const { width, height } = labelDimensions(settings);
  const code = variant.barcode ?? variant.sku;
  const compact = height < 30;
  const topRow = settings.showBrand || settings.showPrice;
  return (
    <div
      dir="rtl"
      className="tag-label flex flex-col overflow-hidden bg-white text-black"
      style={{ width: `${width}mm`, height: `${height}mm`, padding: '1.6mm 2mm 1.2mm', fontFamily: 'var(--font-display)', lineHeight: 1.2 }}
    >
      {/* The nudge moves the print, never the sticker's own edges. */}
      <div className="flex min-h-0 flex-1 flex-col" style={{ transform: `translate(${-settings.offsetX}mm, ${settings.offsetY}mm)` }}>
        {topRow && (
          <div className="flex items-baseline justify-between" style={{ fontSize: compact ? '7.5pt' : '8.5pt' }}>
            <span className="truncate" style={{ fontWeight: 700, letterSpacing: '0.16em' }}>{settings.showBrand ? settings.brand : ''}</span>
            {settings.showPrice && <span style={{ fontWeight: 700 }}>{num(variant.price ?? product.price)} ج.م</span>}
          </div>
        )}
        {settings.showName && (
          <p className="truncate" style={{ fontSize: compact ? '6pt' : '6.5pt', marginTop: '0.4mm' }}>
            {product.name}
          </p>
        )}
        <div className="flex items-center justify-between" style={{ fontSize: compact ? '6.5pt' : '7pt', marginTop: '0.4mm' }}>
          <span className="truncate">{settings.showColor ? variant.color : ''}</span>
          <span dir="ltr" style={{ fontWeight: 700, fontSize: compact ? '8.5pt' : '10pt', border: '0.25mm solid #000', padding: '0 1.4mm', borderRadius: '0.6mm' }}>
            {variant.size}
          </span>
        </div>
        <div className="min-h-0 flex-1" style={{ marginTop: '0.8mm' }}>
          <Barcode value={code} />
        </div>
        <p dir="ltr" className="text-center" style={{ fontSize: '6pt', letterSpacing: '0.12em', marginTop: '0.3mm' }}>
          {code}
        </p>
      </div>
    </div>
  );
}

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

/** The off-screen sheet the printer reads. Its page size is the sticker's size. */
export function LabelSheet({ settings, children }: { settings: LabelSettings; children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const { width, height } = labelDimensions(settings);
  return createPortal(
    <div id="label-sheet">
      <style>{`@page { size: ${width}mm ${height}mm; margin: 0; }`}</style>
      {children}
    </div>,
    document.body,
  );
}

/** The sticker size picker, shared by the model screen and the device setup. */
export function LabelSizeSelect({ settings, onChange }: { settings: LabelSettings; onChange: (patch: Partial<LabelSettings>) => void }) {
  return (
    <Select value={settings.size} onChange={(event) => onChange({ size: event.target.value as LabelSettings['size'] })}>
      {Object.entries(labelPresets).map(([key, option]) => (
        <option key={key} value={key}>
          {option.label}
        </option>
      ))}
      <option value="custom">مقاس تاني</option>
    </Select>
  );
}

type LabelProduct = Pick<Product, 'name' | 'price'>;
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
        <Button variant="primary" size="lg" className="mt-4 w-full" disabled={total === 0 || tooMany} onClick={printLabelSheet}>
          <Printer className="size-5" aria-hidden />
          {total === 0 ? 'اطبع التيكت' : `اطبع ${num(total)} تيكت`}
        </Button>
        <p className={cx('mt-2 text-sm', tooMany ? 'text-selvedge' : 'text-muted')}>
          {tooMany
            ? `أقصى عدد في المرة ${MAX_LABELS} تيكت. قلّل الكميات واطبع على مرتين.`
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
