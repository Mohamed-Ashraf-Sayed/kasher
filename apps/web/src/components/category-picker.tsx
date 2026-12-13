'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import type { CategoryRow } from '@/lib/categories';
import { Button, Input, Select, useToast } from './ui';

const LEVELS = ['القسم', 'الخامة', 'القصة', 'الموديل'];

/**
 * Pick a classification level by level: the section, then what the shop has under it, as deep as the tree goes.
 * Stopping at any level is allowed. A missing classification can be added where you are.
 */
export function CategoryPicker({ categories, value, onChange, onAdded, canAdd }: { categories?: CategoryRow[]; value: string | null; onChange: (id: string | null) => void; onAdded?: () => void; canAdd?: boolean }) {
  const notify = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const { byId, childrenOf } = useMemo(() => {
    const byId = new Map((categories ?? []).map((row) => [row.id, row]));
    const childrenOf = new Map<string, CategoryRow[]>();
    for (const row of categories ?? []) childrenOf.set(row.parentId ?? '', [...(childrenOf.get(row.parentId ?? '') ?? []), row]);
    return { byId, childrenOf };
  }, [categories]);

  // From the section down to the chosen classification.
  const chain: CategoryRow[] = [];
  for (let row = value ? byId.get(value) : undefined; row; row = row.parentId ? byId.get(row.parentId) : undefined) chain.unshift(row);
  const levels = [...chain.map((row, index) => ({ chosen: row.id, options: childrenOf.get(index === 0 ? '' : chain[index - 1].id) ?? [] }))];
  const next = childrenOf.get(chain.at(-1)?.id ?? '') ?? [];
  if (next.length > 0) levels.push({ chosen: '', options: next });

  async function add() {
    const typed = name.trim();
    if (!typed) return;
    try {
      const created = await api<CategoryRow>('/categories', { body: { name: typed, parentId: value } });
      setName('');
      setAdding(false);
      onAdded?.();
      onChange(created.id);
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : 'تعذّر إضافة التصنيف', 'error');
    }
  }

  return (
    // The whole row of the form: eight levels need the room.
    <div className="col-span-full">
      <p className="mb-1.5 text-[14px] font-semibold text-ink">التصنيف</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {levels.map((level, index) => (
          <Select
            key={index}
            aria-label={LEVELS[index] ?? `تفصيل ${index - LEVELS.length + 1}`}
            value={level.chosen}
            onChange={(event) => onChange(event.target.value || (index === 0 ? null : chain[index - 1].id))}
          >
            <option value="">{index === 0 ? 'اختر القسم' : `${LEVELS[index] ?? 'تفصيل'} (اختياري)`}</option>
            {level.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </Select>
        ))}
      </div>
      {chain.length > 0 && <p className="mt-1.5 text-[13px] text-muted">{chain.at(-1)!.path}</p>}
      {canAdd &&
        (adding ? (
          <div className="mt-2 flex gap-2">
            <Input autoFocus aria-label="اسم التصنيف الجديد" placeholder={chain.length ? `تصنيف جديد تحت «${chain.at(-1)!.name}»` : 'قسم جديد'} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), add())} />
            <Button disabled={!name.trim()} onClick={add}>
              أضف
            </Button>
            <Button variant="quiet" onClick={() => setAdding(false)}>
              إلغاء
            </Button>
          </div>
        ) : (
          <button type="button" className="mt-2 inline-flex items-center gap-1 text-[13.5px] font-medium text-denim hover:underline" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" aria-hidden />
            {chain.length ? `تصنيف جديد تحت «${chain.at(-1)!.name}»` : 'قسم جديد'}
          </button>
        ))}
    </div>
  );
}
