'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Search } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp, num, priceNow, sum } from '@/lib/format';
import type { Product } from '@/lib/types';
import { Empty, Input, Loading, Modal } from './ui';
import { ProductVisual } from './product-tile';

/** Find a model by name, code or barcode and hand it back. */
export function ProductPicker({ title, onPick, onClose }: { title: string; onPick: (product: Product) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const { data: products } = useSWR<Product[]>(`/products?q=${encodeURIComponent(query.trim())}`, fetcher, { keepPreviousData: true });

  return (
    <Modal title={title} onClose={onClose}>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input autoFocus aria-label="ابحث عن موديل" placeholder="اسم الموديل، الكود، أو الباركود" value={query} onChange={(event) => setQuery(event.target.value)} className="ps-9" />
      </div>
      {!products ? (
        <Loading />
      ) : products.length === 0 ? (
        <Empty title="مفيش موديل بالاسم ده" />
      ) : (
        <ul className="divide-y divide-line">
          {products.slice(0, 30).map((product) => (
            <li key={product.id}>
              <button type="button" onClick={() => onPick(product)} className="flex w-full items-center gap-3 py-2.5 text-start hover:bg-canvas/60">
                <ProductVisual product={product} className="size-11 shrink-0 overflow-hidden rounded-tag" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{product.name}</span>
                  <span className="num text-sm text-muted">{product.modelCode}</span>
                </span>
                <span className="text-sm text-muted">{num(sum(product.variants, (variant) => variant.quantity))} قطعة</span>
                <span className="num w-20 text-end font-semibold">{egp(priceNow(product))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
