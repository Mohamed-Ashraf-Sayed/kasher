'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button, Input, Swatch, cx } from './ui';
import { VariantMatrix, cellKey, sortSizes, type MatrixColor } from './matrix';

export interface MatrixState {
  colors: MatrixColor[];
  sizes: string[];
  values: Record<string, number | undefined>;
}

const palette: MatrixColor[] = [
  { name: 'أسود', hex: '#1c1c1e' },
  { name: 'أبيض', hex: '#f4f4f0' },
  { name: 'كحلي', hex: '#1f2f56' },
  { name: 'بيج', hex: '#d8c7a8' },
  { name: 'رمادي', hex: '#8a8d91' },
  { name: 'زيتي', hex: '#59603f' },
  { name: 'نبيتي', hex: '#6e1f2f' },
  { name: 'أزرق جينز', hex: '#4a6c9b' },
  { name: 'كاميل', hex: '#b8854f' },
  { name: 'موف', hex: '#8f7aa8' },
  { name: 'وردي', hex: '#e3a6b4' },
  { name: 'أحمر', hex: '#b3261e' },
];

const sizeSets = [
  { label: 'S → XXL', sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { label: '28 → 38', sizes: ['28', '30', '32', '34', '36', '38'] },
  { label: 'مقاس واحد', sizes: ['OS'] },
];

interface Props {
  state: MatrixState;
  onChange: (state: MatrixState) => void;
  /** Colours and sizes that already exist on the model cannot be removed here. */
  locked?: { colors: string[]; sizes: string[] };
}

/** Build a model's grid: pick its colours, pick its sizes, then type the count in each cell. */
export function MatrixEditor({ state, onChange, locked }: Props) {
  const [customColor, setCustomColor] = useState({ name: '', hex: '#7a7f8c' });
  const [customSize, setCustomSize] = useState('');
  const [fill, setFill] = useState('');

  const hasColor = (name: string) => state.colors.some((color) => color.name === name);

  const toggleColor = (color: MatrixColor) =>
    onChange(
      hasColor(color.name)
        ? { ...state, colors: state.colors.filter((existing) => existing.name !== color.name) }
        : { ...state, colors: [...state.colors, color] },
    );

  const setSizes = (sizes: string[]) => onChange({ ...state, sizes: sortSizes([...new Set(sizes)]) });

  function addCustomColor() {
    const name = customColor.name.trim();
    if (!name || hasColor(name)) return;
    onChange({ ...state, colors: [...state.colors, { name, hex: customColor.hex }] });
    setCustomColor({ ...customColor, name: '' });
  }

  function addCustomSize() {
    const size = customSize.trim().toUpperCase();
    if (!size) return;
    setSizes([...state.sizes, size]);
    setCustomSize('');
  }

  function fillEmpty() {
    const quantity = Math.max(0, Math.floor(Number(fill) || 0));
    const values = { ...state.values };
    for (const color of state.colors) {
      for (const size of state.sizes) {
        const key = cellKey(color.name, size);
        if (values[key] === undefined) values[key] = quantity;
      }
    }
    onChange({ ...state, values });
  }

  const chip = (active: boolean) =>
    cx(
      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
      active ? 'border-denim bg-denim-soft text-denim-deep' : 'border-line bg-surface text-muted hover:border-denim hover:text-ink',
    );

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-medium">الألوان</p>
        <div className="flex flex-wrap gap-1.5">
          {[...palette, ...state.colors.filter((color) => !palette.some((preset) => preset.name === color.name))].map((color) => {
            const active = hasColor(color.name);
            const isLocked = locked?.colors.includes(color.name);
            return (
              <button key={color.name} type="button" aria-pressed={active} disabled={isLocked} onClick={() => toggleColor(color)} className={chip(active)}>
                <Swatch hex={color.hex} size={12} />
                {color.name}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex max-w-sm items-center gap-2">
          <input
            type="color"
            aria-label="درجة اللون"
            value={customColor.hex}
            onChange={(event) => setCustomColor({ ...customColor, hex: event.target.value })}
            className="h-10 w-11 shrink-0 cursor-pointer rounded-tag border border-line bg-surface p-1"
          />
          <Input
            placeholder="لون تاني، مثلاً: فستقي"
            value={customColor.name}
            onChange={(event) => setCustomColor({ ...customColor, name: event.target.value })}
            onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), addCustomColor())}
          />
          <Button onClick={addCustomColor} aria-label="أضف اللون">
            <Plus className="size-4" />
          </Button>
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">المقاسات</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {sizeSets.map((set) => (
            <button key={set.label} type="button" onClick={() => setSizes([...state.sizes, ...set.sizes])} className={chip(false)}>
              <Plus className="size-3.5" aria-hidden />
              <span dir="ltr" className="num">{set.label}</span>
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-line" aria-hidden />
          {state.sizes.map((size) => {
            const isLocked = locked?.sizes.includes(size);
            return (
              <span key={size} className={chip(true)}>
                <span className="num">{size}</span>
                {!isLocked && (
                  <button type="button" aria-label={`شيل مقاس ${size}`} onClick={() => setSizes(state.sizes.filter((existing) => existing !== size))} className="hover:text-selvedge">
                    <X className="size-3.5" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
        <div className="mt-2 flex max-w-xs items-center gap-2">
          <Input
            dir="ltr"
            placeholder="مقاس تاني"
            value={customSize}
            onChange={(event) => setCustomSize(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), addCustomSize())}
          />
          <Button onClick={addCustomSize} aria-label="أضف المقاس">
            <Plus className="size-4" />
          </Button>
        </div>
      </div>

      {state.colors.length > 0 && state.sizes.length > 0 ? (
        <div>
          <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm font-medium">الكمية في كل خانة</p>
              <p className="text-xs text-muted">سيب الخانة فاضية لو المقاس ده مش موجود في اللون.</p>
            </div>
            <div className="flex items-center gap-2">
              <Input type="number" min={0} dir="ltr" placeholder="0" aria-label="كمية لكل الخانات الفاضية" value={fill} onChange={(event) => setFill(event.target.value)} className="w-20" />
              <Button size="md" onClick={fillEmpty}>
                املأ الخانات الفاضية
              </Button>
            </div>
          </div>
          <VariantMatrix
            colors={state.colors}
            sizes={state.sizes}
            values={state.values}
            onChange={(key, quantity) => onChange({ ...state, values: { ...state.values, [key]: quantity } })}
          />
        </div>
      ) : (
        <p className="rounded-tag bg-canvas px-4 py-6 text-center text-muted">اختار لون ومقاس على الأقل عشان يظهر جدول الكميات.</p>
      )}
    </div>
  );
}

/** Cells to send to the API: only combinations that have a typed quantity. */
export function matrixCells(state: MatrixState) {
  return state.colors.flatMap((color) =>
    state.sizes.flatMap((size) => {
      const quantity = state.values[cellKey(color.name, size)];
      return quantity === undefined ? [] : [{ color: color.name, colorHex: color.hex, size, quantity }];
    }),
  );
}
