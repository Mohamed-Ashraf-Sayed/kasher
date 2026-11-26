'use client';

import { Swatch, cx } from './ui';

export interface MatrixColor {
  name: string;
  hex: string | null;
}

export const cellKey = (color: string, size: string) => `${color}|${size}`;

interface MatrixProps {
  colors: MatrixColor[];
  sizes: string[];
  /** Quantity per cell. A missing key means the combination does not exist. */
  values: Record<string, number | undefined>;
  onChange?: (key: string, quantity: number) => void;
  /** Pick mode (POS): cells are buttons. */
  onPick?: (color: string, size: string) => void;
  /** In edit mode, combinations that do not exist and cannot be typed into. */
  disabledKeys?: Set<string>;
  lowAt?: number;
}

/**
 * The colour × size grid of one model — the way a shop actually counts a rack.
 * Read-only, editable (stock count) or pickable (cashier), depending on the handlers given.
 */
export function VariantMatrix({ colors, sizes, values, onChange, onPick, disabledKeys, lowAt = 2 }: MatrixProps) {
  const quantity = (color: string, size: string) => values[cellKey(color, size)];
  const rowTotal = (color: string) => sizes.reduce((total, size) => total + (quantity(color, size) ?? 0), 0);
  const columnTotal = (size: string) => colors.reduce((total, color) => total + (quantity(color.name, size) ?? 0), 0);
  const grandTotal = colors.reduce((total, color) => total + rowTotal(color.name), 0);

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-1 text-center">
        <thead>
          <tr className="text-sm text-muted">
            <th scope="col" className="text-start font-medium whitespace-nowrap">
              اللون / المقاس
            </th>
            {sizes.map((size) => (
              <th key={size} scope="col" className="num min-w-11 sm:min-w-14 font-medium">
                {size}
              </th>
            ))}
            <th scope="col" className="min-w-11 sm:min-w-14 font-medium">
              الإجمالي
            </th>
          </tr>
        </thead>
        <tbody>
          {colors.map((color) => (
            <tr key={color.name}>
              <th scope="row" className="py-1 pe-3 text-start font-medium whitespace-nowrap">
                <span className="inline-flex items-center gap-2">
                  <Swatch hex={color.hex} size={16} />
                  {color.name}
                </span>
              </th>
              {sizes.map((size) => {
                const value = quantity(color.name, size);
                const key = cellKey(color.name, size);
                if (onChange && disabledKeys?.has(key)) {
                  return (
                    <td key={size} className="text-line">
                      ·
                    </td>
                  );
                }
                if (onChange) {
                  return (
                    <td key={size}>
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        aria-label={`${color.name} مقاس ${size}`}
                        value={value ?? ''}
                        placeholder="–"
                        onFocus={(event) => event.target.select()}
                        onChange={(event) => onChange(key, Math.max(0, Math.floor(Number(event.target.value) || 0)))}
                        className="num h-11 w-full min-w-11 sm:min-w-14 rounded-tag border border-line bg-surface text-center text-lg focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
                      />
                    </td>
                  );
                }
                const empty = value === undefined;
                const out = value === 0;
                const cell = cx(
                  'num flex h-11 w-full min-w-11 sm:min-w-14 items-center justify-center rounded-tag text-lg',
                  empty && 'text-line',
                  out && 'bg-canvas text-muted line-through decoration-selvedge/60',
                  !empty && !out && value <= lowAt && 'bg-warn-soft text-warn',
                  !empty && !out && value > lowAt && 'bg-denim-soft text-denim-deep',
                );
                return (
                  <td key={size}>
                    {onPick && !empty && !out ? (
                      <button
                        type="button"
                        onClick={() => onPick(color.name, size)}
                        aria-label={`${color.name} مقاس ${size} — متاح ${value}`}
                        className={cx(cell, 'cursor-pointer hover:bg-denim hover:text-white')}
                      >
                        {value}
                      </button>
                    ) : (
                      <span className={cell}>{empty ? '·' : value}</span>
                    )}
                  </td>
                );
              })}
              <td className="num text-lg font-semibold">{rowTotal(color.name)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="text-muted">
            <th scope="row" className="pt-1 text-start text-sm font-medium">
              الإجمالي
            </th>
            {sizes.map((size) => (
              <td key={size} className="num pt-1">
                {columnTotal(size)}
              </td>
            ))}
            <td className="num pt-1 text-lg font-semibold text-ink">{grandTotal}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

const sizeRank = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL'];

/** Letter sizes in their natural order, numeric sizes ascending. */
export function sortSizes(sizes: string[]) {
  return [...sizes].sort((a, b) => {
    const [ra, rb] = [sizeRank.indexOf(a.toUpperCase()), sizeRank.indexOf(b.toUpperCase())];
    if (ra !== -1 && rb !== -1) return ra - rb;
    const [na, nb] = [Number(a), Number(b)];
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    return a.localeCompare(b, 'ar');
  });
}

/** Turn a model's variants into matrix props. */
export function matrixFromVariants(variants: { color: string; colorHex: string | null; size: string; quantity: number }[]) {
  const colors: MatrixColor[] = [];
  const values: Record<string, number> = {};
  for (const variant of variants) {
    if (!colors.some((color) => color.name === variant.color)) colors.push({ name: variant.color, hex: variant.colorHex });
    values[cellKey(variant.color, variant.size)] = variant.quantity;
  }
  return { colors, sizes: sortSizes([...new Set(variants.map((variant) => variant.size))]), values };
}
