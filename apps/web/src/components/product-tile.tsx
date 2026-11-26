'use client';

import type { Product } from '@/lib/types';

/** Model picture, or — when there is none — its colours laid out like fabric swatches. */
export function ProductVisual({ product, className }: { product: Product; className?: string }) {
  if (product.images[0]) {
    // Images live on the store's own WordPress media library, so plain <img> keeps any host working.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={product.images[0]} alt="" loading="lazy" className={`object-cover ${className ?? ''}`} />;
  }
  const hexes = [...new Set(product.variants.map((variant) => variant.colorHex ?? '#c9ced8'))];
  return (
    <div className={`flex ${className ?? ''}`} aria-hidden>
      {hexes.map((hex) => (
        <span key={hex} className="h-full flex-1" style={{ background: hex }} />
      ))}
    </div>
  );
}
