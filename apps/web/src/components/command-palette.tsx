'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { CornerDownLeft, Search } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp, priceNow, sum, num } from '@/lib/format';
import type { Product } from '@/lib/types';
import type { NavItem } from './shell';
import { cx } from './ui';
import { ProductVisual } from './product-tile';

interface Result {
  key: string;
  label: string;
  hint?: string;
  go: string;
  icon?: NavItem['icon'];
  product?: Product;
}

/** Jump anywhere: type a screen's name, or a model's name, code or barcode. */
export function CommandPalette({ items, onClose }: { items: NavItem[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const term = query.trim();
  const { data: products } = useSWR<Product[]>(term.length >= 2 ? `/products?q=${encodeURIComponent(term)}` : null, fetcher, { keepPreviousData: true });

  const results = useMemo<Result[]>(() => {
    const screens = items
      .filter((item) => !term || item.label.includes(term) || item.short.includes(term))
      .map((item) => ({ key: item.href, label: item.label, go: item.href, icon: item.icon }));
    const models = (term.length >= 2 ? (products ?? []) : []).slice(0, 6).map((product) => ({
      key: product.id,
      label: product.name,
      hint: product.modelCode,
      go: `/products?q=${encodeURIComponent(product.modelCode)}`,
      product,
    }));
    return [...models, ...screens];
  }, [items, products, term]);

  useEffect(() => setCursor(0), [term]);
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  function open(result: Result | undefined) {
    if (!result) return;
    onClose();
    router.push(result.go);
  }

  return (
    <div className="animate-fade fixed inset-0 z-50 flex items-start justify-center bg-ink/50 p-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="بحث" onMouseDown={(event) => event.stopPropagation()} className="animate-rise w-full max-w-xl overflow-hidden rounded-[10px] bg-surface shadow-lift">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-[18px] shrink-0 text-faint" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onClose();
              if (event.key === 'ArrowDown') (event.preventDefault(), setCursor((current) => Math.min(results.length - 1, current + 1)));
              if (event.key === 'ArrowUp') (event.preventDefault(), setCursor((current) => Math.max(0, current - 1)));
              if (event.key === 'Enter') open(results[cursor]);
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-label="ابحث عن شاشة أو موديل"
            placeholder="اسم شاشة، أو اسم موديل، كود، باركود"
            className="h-12 flex-1 bg-transparent text-[15px] placeholder:text-faint focus:outline-none"
          />
          <kbd dir="ltr" className="num rounded border border-line px-1.5 text-[12px] leading-5 text-faint">Esc</kbd>
        </div>
        <ul id="palette-results" role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">مفيش نتيجة بالاسم ده</li>}
          {results.map((result, index) => (
            <li key={result.key} role="option" aria-selected={index === cursor}>
              <button
                type="button"
                onMouseEnter={() => setCursor(index)}
                onClick={() => open(result)}
                className={cx('flex w-full items-center gap-3 rounded-tag px-3 py-2 text-start', index === cursor ? 'bg-denim-soft' : '')}
              >
                {result.product ? (
                  <ProductVisual product={result.product} className="size-8 shrink-0 overflow-hidden rounded-md" />
                ) : (
                  result.icon && (
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-subtle text-muted">
                      <result.icon className="size-4" aria-hidden />
                    </span>
                  )
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{result.label}</span>
                  {result.product && (
                    <span className="num block text-xs text-muted">
                      {result.hint} — {num(sum(result.product.variants, (variant) => variant.quantity))} قطعة
                    </span>
                  )}
                </span>
                {result.product && <span className="num text-sm font-semibold text-body">{egp(priceNow(result.product))}</span>}
                {index === cursor && <CornerDownLeft className="size-4 text-denim" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
