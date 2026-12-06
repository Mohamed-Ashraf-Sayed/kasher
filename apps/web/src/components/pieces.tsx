'use client';

import type { Product } from '@/lib/types';
import { VariantMatrix, cellKey, matrixFromVariants } from './matrix';
import { Select } from './ui';
import { paymentLabels } from '@/lib/format';
import type { MoneyMethod } from '@/lib/types';

export type Quantities = Record<string, number | undefined>;

/** The pieces of one model picked in a colour × size grid, as API lines. Never more than what is on the shelf. */
export const piecesOf = (product: Product, quantities: Quantities) =>
  product.variants.flatMap((variant) => {
    const quantity = Math.min(quantities[cellKey(variant.color, variant.size)] ?? 0, Math.max(0, variant.quantity));
    return quantity > 0 ? [{ variantId: variant.id, quantity }] : [];
  });

/** Type how many pieces of each colour and size, out of what the shop has. */
export function PieceGrid({ product, quantities, onChange }: { product: Product; quantities: Quantities; onChange: (quantities: Quantities) => void }) {
  const matrix = matrixFromVariants(product.variants);
  // Cells that do not exist, or have nothing on the shelf, cannot be typed into.
  const closed = new Set(
    matrix.colors.flatMap((color) => matrix.sizes.map((size) => cellKey(color.name, size))).filter((key) => !((matrix.values[key] ?? 0) > 0)),
  );
  return (
    <VariantMatrix
      colors={matrix.colors}
      sizes={matrix.sizes}
      values={quantities}
      disabledKeys={closed}
      onChange={(key, quantity) => onChange({ ...quantities, [key]: Math.min(quantity, matrix.values[key] ?? 0) })}
    />
  );
}

const moneyMethods: MoneyMethod[] = ['CASH', 'CARD', 'WALLET', 'INSTAPAY'];

export function MethodSelect({ value, onChange }: { value: MoneyMethod; onChange: (value: MoneyMethod) => void }) {
  return (
    <Select value={value} onChange={(event) => onChange(event.target.value as MoneyMethod)}>
      {moneyMethods.map((method) => (
        <option key={method} value={method}>
          {paymentLabels[method]}
        </option>
      ))}
    </Select>
  );
}
