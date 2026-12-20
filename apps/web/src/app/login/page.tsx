'use client';

import { readInvoiceLink } from '@/lib/invoice-links';
import useSWR from 'swr';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff, PackageCheck, ScanBarcode, Shirt } from 'lucide-react';
import { api, appUrl, fetcher, session } from '@/lib/api';
import { roleLabels, type Role, type User } from '@/lib/types';
import { BrandMark, Button, ErrorNote, Field, Input, Wordmark } from '@/components/ui';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Filled only when the server runs with quick sign-in on (a demo or a local copy).
  const { data: quick } = useSWR<{ id: string; name: string; role: Role }[]>('/auth/quick', fetcher, { shouldRetryOnError: false });

  const signIn = (event: FormEvent) => {
    event.preventDefault();
    return enter('/auth/login', { email, password });
  };

  async function enter(path: string, body: Record<string, string>) {
    setBusy(true);
    setError('');
    try {
      const { token, user } = await api<{ token: string; user: User }>(path, { body });
      session.clear();
      session.save(token, user);
      const pending = sessionStorage.getItem('vero.invoice');
      sessionStorage.removeItem('vero.invoice');
      if (pending && /^\/sales\?invoice=\d+(&return=[\w-]+)?$/.test(pending) && readInvoiceLink(window.location.origin + pending) && user.capabilities.includes('sell')) {
        window.location.replace(appUrl(pending));
        return;
      }
      // Land each role where its day starts.
      const destination = user.capabilities.includes('reports') ? '/' : user.capabilities.includes('sell') ? '/pos' : '/products';
      window.location.replace(appUrl(destination));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر تسجيل الدخول');
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      <BrandSide />

      <main className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:order-first lg:px-16">
        <div className="mx-auto w-full max-w-[24rem]">
          {/* Phones see the mark above the form; on wide screens it lives on the ink side. */}
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <BrandMark className="size-10" />
            <Wordmark className="text-[22px] text-ink" />
          </div>

          <h1 className="text-[26px] font-bold text-ink">تسجيل الدخول</h1>
          <div className="stitch mt-3 w-16 text-camel" aria-hidden />

          <form onSubmit={signIn} className="mt-8 space-y-5">
            <Field label="البريد الإلكتروني">
              <Input type="email" dir="ltr" autoComplete="username" required autoFocus placeholder="name@vero.com" value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 text-[15px]" />
            </Field>
            {/* The show/hide toggle sits outside the label, so the field's name stays just "كلمة المرور". */}
            <div>
              <label htmlFor="password" className="mb-1.5 block text-[13px] font-medium text-body">
                كلمة المرور
              </label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-12 ps-3 pe-12 text-[15px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'اخفي كلمة المرور' : 'اظهر كلمة المرور'}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 end-0 flex w-12 items-center justify-center text-muted hover:text-ink"
                >
                  {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                </button>
              </div>
            </div>
            {error && <ErrorNote message={error} />}
            <Button type="submit" variant="primary" busy={busy} className="h-12 w-full text-[15px] font-semibold">
              دخول
            </Button>
          </form>

          {quick && quick.length > 0 && (
            <div className="mt-8 border-t border-line pt-5">
              <h2 className="text-[14.5px] font-semibold text-ink">دخول سريع</h2>
              <div className="mt-3 grid gap-2">
                {quick.map((account) => (
                  <button
                    key={account.id}
                    type="button"
                    disabled={busy}
                    onClick={() => enter('/auth/quick', { userId: account.id })}
                    className="flex h-12 items-center justify-between rounded-tag border border-line-strong bg-surface px-4 text-start transition-colors hover:border-denim hover:bg-denim-soft disabled:opacity-50"
                  >
                    <span className="text-[15px] font-semibold text-ink">{roleLabels[account.role]}</span>
                    <span className="text-[13.5px] text-muted">{account.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="mt-8 border-t border-line pt-5 text-[13px] leading-relaxed text-muted">نسيت كلمة المرور؟ صاحب المحل يغيّرها من «الإعدادات ← حسابات الموظفين».</p>
        </div>
      </main>
    </div>
  );
}

/** The ink side: the shop's name set large, and the thing the whole system turns on — the tag on a garment. */
function BrandSide() {
  return (
    <aside className="relative hidden overflow-hidden bg-denim-deep text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="flex items-center gap-3">
        <BrandMark invert className="size-10" />
        <div className="leading-tight">
          <Wordmark className="text-[20px]" />
          <p className="text-[12px] text-white/50">نقطة البيع والمخزون</p>
        </div>
      </div>

      <HangTag />

      <div>
        <div className="stitch mb-5 text-camel-bright/70" aria-hidden />
        <ul className="grid grid-cols-3 gap-6 text-[13px] text-white/65">
          {[
            [ScanBarcode, 'بيع بالباركود'],
            [Shirt, 'ألوان ومقاسات لكل موديل'],
            [PackageCheck, 'المحل والموقع على مخزون واحد'],
          ].map(([Icon, text]) => {
            const ItemIcon = Icon as typeof ScanBarcode;
            return (
              <li key={text as string} className="flex items-center gap-2.5">
                <ItemIcon className="size-[18px] shrink-0 text-camel-bright" strokeWidth={1.7} aria-hidden />
                {text as string}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}

// Bar widths of a made-up code: the picture of a barcode, not one a scanner would read.
const bars = [3, 1, 2, 1, 1, 3, 2, 1, 3, 1, 1, 2, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 1, 2, 3, 1, 1, 2, 3];

/** A garment tag hanging from its string, tilted as if it had just been let go. */
function HangTag() {
  let x = 0;
  return (
    <div className="pointer-events-none relative mx-auto flex flex-1 items-center justify-center select-none" aria-hidden>
      <p dir="ltr" className="absolute text-[15rem] leading-none font-bold tracking-[0.06em] text-white/[0.045]">
        FERO
      </p>
      <div className="thread-in absolute top-0 left-1/2 h-[calc(50%-9.5rem)] w-px bg-camel-bright/80" />
      <div className="animate-settle relative w-[15.5rem] rotate-[-5deg] bg-[#f7f5ef] px-6 pt-12 pb-6 text-ink shadow-[0_30px_60px_-20px_rgb(0_0_0/0.7)]" style={{ clipPath: 'polygon(18% 0, 82% 0, 100% 9%, 100% 100%, 0 100%, 0 9%)' }}>
        <span className="absolute top-4 left-1/2 size-3.5 -translate-x-1/2 rounded-full border-2 border-camel bg-denim-deep" />
        <p dir="ltr" className="text-center text-[23px] font-bold tracking-[0.12em] whitespace-nowrap">FERO STORE</p>
        <p className="text-center text-[13px] font-semibold">فيرو ستور</p>
        <p className="mt-1 text-center text-[12px] text-body">
          بليزر كلاسيك <bdo dir="ltr" className="num">VR-1004</bdo>
        </p>
        <svg viewBox="0 0 68 22" className="mt-4 h-14 w-full" preserveAspectRatio="none">
          {bars.map((width, index) => {
            const at = x;
            x += width;
            return index % 2 === 0 ? <rect key={index} x={at} y={0} width={width} height={22} fill="#0b1e3d" /> : null;
          })}
        </svg>
        <div className="mt-3 flex items-start justify-between text-[12px]">
          <div className="leading-relaxed">
            <p>اللون: أسود</p>
            <p>
              المقاس: <bdo dir="ltr" className="font-bold">M</bdo>
            </p>
          </div>
          <span dir="ltr" className="num bg-denim-deep px-2 py-0.5 text-[12px] font-bold tracking-[0.08em] text-white">20000031</span>
        </div>
        <div className="stitch mt-4 text-ink/25" />
        <p dir="ltr" className="num mt-3 flex items-baseline gap-2">
          <span className="text-[24px] font-bold">1,450.00 L.E</span>
        </p>
      </div>
    </div>
  );
}
