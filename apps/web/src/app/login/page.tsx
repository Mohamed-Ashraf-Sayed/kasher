'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, session } from '@/lib/api';
import type { User } from '@/lib/types';
import { Button, ErrorNote, Field, Input } from '@/components/ui';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-denim-deep text-white lg:block">
        <div className="selvedge thread-in absolute inset-y-0 end-0 w-2.5" aria-hidden />
        <p
          aria-hidden
          className="absolute -bottom-[0.14em] start-6 font-display text-[min(15rem,16.5vw)] leading-none font-bold tracking-tight text-white/[0.07] select-none"
        >
          VERO
        </p>
        <div className="relative flex h-full flex-col justify-between p-14">
          <p className="font-display text-4xl font-bold tracking-[0.18em]">VERO</p>
          <p className="max-w-[16ch] font-display text-4xl leading-snug font-medium text-balance">
            المحل والموقع على مخزون واحد.
          </p>
        </div>
      </div>
      <div className="flex items-center justify-center px-6 py-12">
        <form onSubmit={signIn} className="w-full max-w-sm space-y-5">
          <div>
            <p className="font-display text-3xl font-bold tracking-[0.18em] text-denim-deep lg:hidden">VERO</p>
            <h1 className="mt-6 text-2xl font-semibold lg:mt-0">تسجيل الدخول</h1>
            <p className="mt-1 text-muted">ادخل بحسابك عشان تفتح الكاشير.</p>
          </div>
          <Field label="البريد الإلكتروني">
            <Input type="email" dir="ltr" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Field label="كلمة المرور">
            <Input type="password" dir="ltr" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          {error && <ErrorNote message={error} />}
          <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">
            دخول
          </Button>
        </form>
      </div>
    </div>
  );
}
