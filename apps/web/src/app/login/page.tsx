'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, session } from '@/lib/api';
import type { User } from '@/lib/types';
import { BrandMark, Button, ErrorNote, Field, Input, Wordmark } from '@/components/ui';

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
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[25rem]">
        <div className="mb-7 flex flex-col items-center text-center">
          <BrandMark className="size-11 rounded-xl shadow-xs" />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight text-ink">تسجيل الدخول</h1>
          <p className="mt-1 text-sm text-muted">ادخل بحسابك عشان تفتح نظام VERO.</p>
        </div>
        <form onSubmit={signIn} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-card sm:p-7">
          <Field label="البريد الإلكتروني">
            <Input type="email" dir="ltr" autoComplete="username" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} className="h-10" />
          </Field>
          <Field label="كلمة المرور">
            <Input type="password" dir="ltr" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="h-10" />
          </Field>
          {error && <ErrorNote message={error} />}
          <Button type="submit" variant="primary" busy={busy} className="h-10 w-full">
            دخول
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-faint">
          <Wordmark className="text-muted" /> — نقطة البيع والمخزون وطلبات الأونلاين
        </p>
      </div>
    </div>
  );
}
