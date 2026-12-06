'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { api, session, uploadAvatar } from '@/lib/api';
import type { User } from '@/lib/types';
import { Avatar } from './avatar';
import { useAction } from './ui';

/** The signed-in person's avatar in the top bar; a click lets them change or remove their own photo. */
export function MyPhoto({ user, onChange }: { user: User; onChange: (user: User) => void }) {
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  function saved(avatarUrl: string | null) {
    const next = { ...user, avatarUrl };
    session.save(session.token()!, next);
    onChange(next);
  }

  async function upload(file: File | undefined) {
    setOpen(false);
    if (!file) return;
    const updated = await run(() => uploadAvatar<{ avatarUrl: string }>(user.id, file), 'اتغيّرت صورتك');
    if (updated) saved(updated.avatarUrl);
  }

  async function remove() {
    setOpen(false);
    const updated = await run(() => api<{ avatarUrl: null }>(`/users/${user.id}/avatar`, { method: 'DELETE' }), 'اتشالت صورتك');
    if (updated) saved(null);
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={busy || !user.id}
        aria-label="صورتك"
        aria-expanded={open}
        className="group relative block rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-denim"
      >
        <Avatar name={user.name} src={user.avatarUrl} className={busy ? 'size-10 animate-pulse shadow-xs' : 'size-10 shadow-xs'} />
        <span className="absolute -end-0.5 -bottom-0.5 flex size-[18px] items-center justify-center rounded-full bg-denim text-white ring-2 ring-surface transition-transform group-hover:scale-110" aria-hidden>
          <Camera className="size-2.5" strokeWidth={2.4} />
        </span>
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => upload(event.target.files?.[0]).finally(() => (event.target.value = ''))} />

      {open && (
        <div role="menu" className="animate-rise absolute end-0 top-12 z-30 w-48 rounded-[10px] bg-surface p-1.5 shadow-lift ring-1 ring-line">
          <button type="button" role="menuitem" onClick={() => input.current?.click()} className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-start text-[13.5px] text-ink hover:bg-hover">
            <Camera className="size-4 text-muted" aria-hidden />
            {user.avatarUrl ? 'غيّر صورتك' : 'حط صورتك'}
          </button>
          {user.avatarUrl && (
            <button type="button" role="menuitem" onClick={remove} className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-start text-[13.5px] text-selvedge hover:bg-hover">
              <Trash2 className="size-4" aria-hidden />
              شيل الصورة
            </button>
          )}
        </div>
      )}
    </div>
  );
}
