'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUp, Eye, EyeOff, PackageCheck, Receipt, ScanBarcode, Shirt } from 'lucide-react';
import { api, session } from '@/lib/api';
import type { User } from '@/lib/types';
import { BrandMark, Button, ErrorNote, Field, Input } from '@/components/ui';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { token, user } = await api<{ token: string; user: User }>('/auth/login', { body: { email, password } });
      session.clear();
      session.save(token, user);
      // Land each role where its day starts.
      router.replace(user.capabilities.includes('reports') ? '/' : user.capabilities.includes('sell') ? '/pos' : '/products');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر تسجيل الدخول');
      setBusy(false);
    }
  }

  return (
    <div className="relative isolate min-h-dvh overflow-hidden bg-[#0e1a3f] text-white">
      <Backdrop />

      <div className="relative mx-auto grid min-h-dvh max-w-[1360px] content-center items-center gap-8 px-5 py-8 sm:px-10 lg:grid-cols-[1fr_minmax(0,460px)] lg:gap-16 lg:px-14 lg:py-12">
        {/* Phones see the logo above the card; on wide screens it lives with the brand content. */}
        <div className="flex items-center gap-3 lg:hidden">
          <BrandMark className="size-10 rounded-[11px]" />
          <span className="text-[22px] font-bold tracking-[0.14em]">VERO</span>
        </div>

        <BrandSide />

        <main className="w-full rounded-[24px] bg-surface p-7 text-ink shadow-[0_30px_80px_-20px_rgb(0_0_0/0.55)] sm:p-10">
          <h1 className="text-[28px] font-semibold tracking-tight text-ink">أهلاً بيك تاني</h1>
          <p className="mt-2 text-[15px] text-muted">سجّل دخولك بحسابك عشان تفتح الكاشير والمخزون.</p>

          <form onSubmit={signIn} className="mt-8 space-y-5">
            <Field label="البريد الإلكتروني">
              <Input type="email" dir="ltr" autoComplete="username" required autoFocus placeholder="name@vero.com" value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 rounded-[12px] text-[15px]" />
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
                  className="h-12 rounded-[12px] ps-3 pe-12 text-[15px]"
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
            <Button type="submit" variant="primary" busy={busy} className="h-12 w-full rounded-[12px] text-[15px]">
              دخول
            </Button>
          </form>

          <p className="mt-6 border-t border-line pt-5 text-[13px] leading-relaxed text-muted">نسيت كلمة المرور؟ صاحب المحل يقدر يغيّرها لك من «الإعدادات ← حسابات الموظفين».</p>
        </main>

      </div>
    </div>
  );
}

/** Light and texture over the whole navy page: soft glows, a fine grid, and the name set huge. */
function Backdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden>
      <div className="absolute -top-40 -start-32 size-[560px] rounded-full bg-[#2f6fed] opacity-30 blur-[130px]" />
      <div className="absolute -bottom-48 -end-24 size-[480px] rounded-full bg-[#5b8cff] opacity-20 blur-[130px]" />
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '48px 48px' }}
      />
      <p className="absolute -bottom-12 start-0 text-[19rem] leading-none font-black tracking-[0.04em] whitespace-nowrap text-white/[0.04] select-none" dir="ltr">
        VERO
      </p>
    </div>
  );
}

/** The brand content on the navy page: the brand, what the system does, and a glimpse of the screens behind the door. */
function BrandSide() {
  return (
    <aside className="hidden flex-col lg:flex">
      <div className="flex items-center gap-3">
        <BrandMark className="size-12 rounded-[13px] shadow-[0_8px_24px_-8px_rgb(47_111_237/0.8)]" />
        <div className="leading-tight">
          <p className="text-[26px] font-bold tracking-[0.16em]">VERO</p>
          <p className="text-[13px] text-white/60">نقطة البيع والمخزون</p>
        </div>
      </div>

      <div className="mt-14">
        <h2 className="max-w-[15ch] text-[38px] leading-[1.25] font-semibold tracking-tight">المحل والموقع على مخزون واحد.</h2>
        <ul className="mt-6 space-y-3 text-[15px] text-white/75">
          {[
            [ScanBarcode, 'بيع بالباركود والفاتورة بتتطبع في ثانية'],
            [Shirt, 'كل موديل بكود واحد وجدول ألوان ومقاسات'],
            [PackageCheck, 'طلبات الموقع وفترة المرتجع تحت عينك'],
          ].map(([Icon, text]) => {
            const ItemIcon = Icon as typeof ScanBarcode;
            return (
              <li key={text as string} className="flex items-center gap-3">
                <span className="flex size-8 items-center justify-center rounded-full bg-white/10">
                  <ItemIcon className="size-4" strokeWidth={1.8} />
                </span>
                {text as string}
              </li>
            );
          })}
        </ul>
      </div>

      {/* A glimpse of the dashboard, as two floating glass cards. */}
      <div className="mt-10 grid max-w-[560px] grid-cols-2 gap-4">
        <div className="rounded-[18px] border border-white/10 bg-white/[0.07] p-5 backdrop-blur-md">
          <div className="flex items-center gap-2.5 text-[13px] text-white/70">
            <span className="flex size-8 items-center justify-center rounded-full bg-[#2f6fed]">
              <Receipt className="size-4" strokeWidth={1.8} />
            </span>
            مبيعات النهارده
          </div>
          <p className="num mt-3 text-[26px] font-semibold" dir="ltr">
            8,930 <span className="text-[14px] font-medium text-white/60">EGP</span>
          </p>
          <p className="mt-1 flex items-center gap-1 text-[12px] text-[#6ee7a8]">
            <ArrowUp className="size-3" strokeWidth={2.4} />
            <span className="num">12.4%</span>
            <span className="text-white/50">عن امبارح</span>
          </p>
          <div className="mt-4 flex h-14 items-end gap-2" aria-hidden>
            {[38, 52, 30, 64, 46, 72, 100].map((height, index) => (
              <span key={index} className={index === 6 ? 'flex-1 rounded-t-[5px] bg-[#5b8cff]' : 'flex-1 rounded-t-[5px] bg-white/15'} style={{ height: `${height}%` }} />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <div className="rounded-[18px] border border-white/10 bg-white/[0.07] p-5 backdrop-blur-md">
            <p className="text-[13px] text-white/70">طلبات الموقع</p>
            <p className="num mt-2 text-[22px] font-semibold">3 <span className="text-[13px] font-medium text-white/60">مستنية تتجهّز</span></p>
          </div>
          <div className="rounded-[18px] border border-white/10 bg-white/[0.07] p-5 backdrop-blur-md">
            <p className="text-[13px] text-white/70">هدف الشهر</p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15">
              <div className="h-full w-[62%] rounded-full bg-gradient-to-l from-[#5b8cff] to-[#2f6fed]" />
            </div>
            <p className="num mt-2 text-[12px] text-white/60">62%</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
