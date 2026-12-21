'use client';

import { useRef } from 'react';
import { ImagePlus, Star, X } from 'lucide-react';
import { uploadImage } from '@/lib/api';
import { cx, useAction } from './ui';

const MAX_IMAGES = 12;

interface Props {
  images: string[];
  onChange: (images: string[]) => void;
}

/** Pictures of a model. The first one is the cover shown in the cashier and on the website. */
export function ImagePicker({ images, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();

  async function add(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_IMAGES - images.length;
    const uploaded = await run(async () => {
      const urls: string[] = [];
      for (const file of [...files].slice(0, room)) urls.push(await uploadImage(file));
      return urls;
    });
    if (uploaded) onChange([...images, ...uploaded]);
    if (input.current) input.current.value = '';
  }

  const makeCover = (url: string) => onChange([url, ...images.filter((image) => image !== url)]);

  return (
    <div>
      <p className="mb-1 text-sm font-medium">الصور</p>
      <ul className="flex flex-wrap gap-2">
        {images.map((url, index) => (
          <li key={url} className={cx('group relative size-24 overflow-hidden rounded-tag border', index === 0 ? 'border-denim ring-2 ring-denim/25' : 'border-line')}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`صورة ${index + 1}`} className="size-full object-cover" />
            {index === 0 ? (
              <span className="absolute inset-x-0 bottom-0 bg-denim py-0.5 text-center text-[12px] text-white">الغلاف</span>
            ) : (
              <button
                type="button"
                onClick={() => makeCover(url)}
                aria-label={`خلّي صورة ${index + 1} هي الغلاف`}
                className="absolute start-1 bottom-1 rounded-full bg-white/90 p-1 text-ink shadow hover:text-denim"
              >
                <Star className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange(images.filter((image) => image !== url))}
              aria-label={`شيل صورة ${index + 1}`}
              className="absolute end-1 top-1 rounded-full bg-white/90 p-1 text-ink shadow hover:text-selvedge"
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
        {images.length < MAX_IMAGES && (
          <li>
            <button
              type="button"
              disabled={busy}
              onClick={() => input.current?.click()}
              className="flex size-24 flex-col items-center justify-center gap-1 rounded-tag border border-dashed border-line text-sm text-muted transition-colors hover:border-denim hover:text-denim disabled:opacity-60"
            >
              <ImagePlus className={cx('size-5', busy && 'animate-pulse')} aria-hidden />
              {busy ? 'بيترفع' : 'ضيف صور'}
            </button>
          </li>
        )}
      </ul>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(event) => add(event.target.files)} />
      <p className="mt-1 text-xs text-muted">أول صورة هي الغلاف. الصور بتتبعت للموقع مع الموديل.</p>
    </div>
  );
}

/** Keep the association attached to the photo when the cover is reordered. */
export function ColorPhotos({ images, colors, value, onChange }: {
  images: string[];
  colors: string[];
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  if (!colors.length || !images.length) return null;
  return (
    <fieldset className="mt-4 space-y-3 rounded-tag border border-line p-3">
      <legend className="px-1 text-sm font-semibold">صور الألوان على الموقع</legend>
      <p className="text-xs text-muted">اختار صورة لكل لون من صور الموديل. الاختيار ينطبق على كل المقاسات. صورة اللون المحددة يدويًا في ووكومرس لها الأولوية.</p>
      {colors.map(color => (
        <div key={color} role="group" aria-label={`صورة اللون ${color}`} className="flex flex-wrap items-center gap-2">
          <span className="min-w-16 text-sm font-semibold">{color}</span>
          {images.map((src, index) => (
            <button key={src} type="button" aria-pressed={value[color] === src}
              aria-label={`صورة ${index + 1} للون ${color}`}
              onClick={() => onChange({ ...value, [color]: src })}
              className="size-14 overflow-hidden rounded-tag border border-line aria-pressed:ring-2 aria-pressed:ring-denim aria-pressed:ring-offset-1">
              <img src={src} alt="" className="size-full object-cover" />
            </button>
          ))}
          {images.includes(value[color]) && (
            <button type="button" className="text-xs text-muted underline" onClick={() => {
              const next = { ...value };
              delete next[color];
              onChange(next);
            }}>إلغاء الربط</button>
          )}
        </div>
      ))}
    </fieldset>
  );
}
