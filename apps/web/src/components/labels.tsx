'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { Printer } from 'lucide-react';
import { num, sum } from '@/lib/format';
import type { Product, Variant } from '@/lib/types';
import { Button, Select, Swatch, cx } from './ui';
import { sortSizes } from './matrix';

const sizes = {
  '50x30': { width: 50, height: 30, label: '50 × 30 مم' },
  '40x25': { width: 40, height: 25, label: '40 × 25 مم' },
  '38x25': { width: 38, height: 25, label: '38 × 25 مم' },
} as const;

type SizeKey = keyof typeof sizes;

const MAX_LABELS = 600;
const SIZE_STORAGE_KEY = 'vero.labelSize';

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
export function TagLabel({ product, variant, size }: { product: Product; variant: Variant; size: SizeKey }) {
  const { width, height } = sizes[size];
  const code = variant.barcode ?? variant.sku;
  const compact = height < 30;
  return (
    <div
      dir="rtl"
      className="tag-label flex flex-col overflow-hidden bg-white text-black"
      style={{ width: `${width}mm`, height: `${height}mm`, padding: '1.6mm 2mm 1.2mm', fontFamily: 'var(--font-display)', lineHeight: 1.2 }}
    >
      <div className="flex items-baseline justify-between" style={{ fontSize: compact ? '7.5pt' : '8.5pt' }}>
        <span style={{ fontWeight: 700, letterSpacing: '0.16em' }}>VERO</span>
        <span style={{ fontWeight: 700 }}>{num(variant.price ?? product.price)} ج.م</span>
      </div>
      <p className="truncate" style={{ fontSize: compact ? '6pt' : '6.5pt', marginTop: '0.4mm' }}>
        {product.name}
      </p>
      <div className="flex items-center justify-between" style={{ fontSize: compact ? '6.5pt' : '7pt', marginTop: '0.4mm' }}>
        <span className="truncate">{variant.color}</span>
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
  );
}

/** Choose how many tags to print for each piece of a model, then send them to the label printer. */
export function LabelPrinter({ product }: { product: Product }) {
  const [size, setSize] = useState<SizeKey>('50x30');
  const [quantities, setQuantities] = useState<Record<string, number>>(() =>
    Object.fromEntries(product.variants.map((variant) => [variant.id, Math.max(0, variant.quantity)])),
  );
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      const saved = window.localStorage.getItem(SIZE_STORAGE_KEY);
      if (saved && saved in sizes) setSize(saved as SizeKey);
    } catch {
      // Storage can be unavailable (private window); the default size still works.
    }
  }, []);

  function chooseSize(value: SizeKey) {
    setSize(value);
    try {
      window.localStorage.setItem(SIZE_STORAGE_KEY, value);
    } catch {}
  }

  const setAll = (pick: (variant: Variant) => number) =>
    setQuantities(Object.fromEntries(product.variants.map((variant) => [variant.id, pick(variant)])));

  const total = sum(product.variants, (variant) => quantities[variant.id] ?? 0);
  const tooMany = total > MAX_LABELS;
  const sample = product.variants.find((variant) => (quantities[variant.id] ?? 0) > 0) ?? product.variants[0];
  const colors = [...new Set(product.variants.map((variant) => variant.color))];
  const sizeOrder = sortSizes([...new Set(product.variants.map((variant) => variant.size))]);
  const ordered = colors.flatMap((color) =>
    sizeOrder.flatMap((variantSize) => product.variants.filter((variant) => variant.color === color && variant.size === variantSize)),
  );

  function print() {
    document.body.classList.add('printing-labels');
    const done = () => {
      document.body.classList.remove('printing-labels');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  }

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_auto]">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setAll((variant) => Math.max(0, variant.quantity))}>
            تيكت لكل قطعة في المخزن
          </Button>
          <Button size="sm" onClick={() => setAll(() => 1)}>
            واحد لكل مقاس
          </Button>
          <Button size="sm" variant="quiet" onClick={() => setAll(() => 0)}>
            صفّر الكل
          </Button>
        </div>
        <ul className="divide-y divide-line rounded-tag border border-line">
          {ordered.map((variant) => (
            <li key={variant.id} className="flex items-center gap-3 px-3 py-2">
              <Swatch hex={variant.colorHex} size={14} />
              <span className="min-w-0 flex-1 truncate">{variant.color}</span>
              <span dir="ltr" className="num w-12 rounded-tag bg-canvas px-1.5 text-center text-sm">{variant.size}</span>
              <span dir="ltr" className="num hidden w-24 text-sm text-muted sm:block">{variant.barcode ?? variant.sku}</span>
              <input
                type="number"
                min={0}
                inputMode="numeric"
                aria-label={`عدد التيكت: ${variant.color} مقاس ${variant.size}`}
                value={quantities[variant.id] ?? 0}
                onFocus={(event) => event.target.select()}
                onChange={(event) => setQuantities({ ...quantities, [variant.id]: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                className="num h-9 w-16 rounded-tag border border-line bg-surface text-center focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="md:w-64">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">مقاس التيكت</span>
          <Select value={size} onChange={(event) => chooseSize(event.target.value as SizeKey)}>
            {Object.entries(sizes).map(([key, option]) => (
              <option key={key} value={key}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
        <div className="mt-4 flex justify-center rounded-tag bg-canvas px-4 py-6">
          <div className="shadow-lift" style={{ zoom: 1.25 }}>
            {sample && <TagLabel product={product} variant={sample} size={size} />}
          </div>
        </div>
        <Button variant="primary" size="lg" className="mt-4 w-full" disabled={total === 0 || tooMany} onClick={print}>
          <Printer className="size-5" aria-hidden />
          {total === 0 ? 'اطبع التيكت' : `اطبع ${num(total)} تيكت`}
        </Button>
        <p className={cx('mt-2 text-sm', tooMany ? 'text-selvedge' : 'text-muted')}>
          {tooMany
            ? `أقصى عدد في المرة ${MAX_LABELS} تيكت. قلّل الكميات واطبع على مرتين.`
            : 'في نافذة الطباعة اختار طابعة الاستيكر، وخلّي الهوامش «بدون».'}
        </p>
      </div>

      {mounted &&
        createPortal(
          <div id="label-sheet">
            <style>{`@page { size: ${sizes[size].width}mm ${sizes[size].height}mm; margin: 0; }`}</style>
            {ordered.flatMap((variant) =>
              Array.from({ length: tooMany ? 0 : (quantities[variant.id] ?? 0) }, (_, index) => (
                <TagLabel key={`${variant.id}-${index}`} product={product} variant={variant} size={size} />
              )),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
