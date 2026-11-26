'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Copy } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { formatDateTime, num } from '@/lib/format';
import type { StoreSettings } from '@/lib/types';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Panel, Select, useAction, useToast } from '@/components/ui';
import { useUser } from '@/components/shell';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function SettingsPage() {
  const user = useUser();
  if (user.id && user.role !== 'ADMIN') {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="الإعدادات للمدير فقط." />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
      <PageHeader title="الإعدادات والربط" description="سياسة المرتجع، ربط موقع WordPress، مفاتيح الـ API، وحسابات الموظفين." />
      <StoreSection />
      <WooSection />
      <ApiKeysSection />
      <UsersSection />
    </div>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Panel>
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      <div className="p-5">{children}</div>
    </Panel>
  );
}

function StoreSection() {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<StoreSettings>('/settings/store', fetcher);
  const [form, setForm] = useState<StoreSettings | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!form) return <Loading />;

  return (
    <Section title="المحل وسياسة المرتجع">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="فترة المرتجع (بالأيام)" hint="الطلب بيفضل معلّق المدة دي بعد التسليم وبعدها بيتقفل لوحده.">
          <Input type="number" min={0} max={90} dir="ltr" value={form.returnDays} onChange={(event) => setForm({ ...form, returnDays: Number(event.target.value) })} />
        </Field>
        <Field label="تنبيه قرب النفاد عند" hint="المقاس اللي كميته توصل للرقم ده أو أقل بيظهر في الرئيسية.">
          <Input type="number" min={0} max={50} dir="ltr" value={form.lowStockThreshold} onChange={(event) => setForm({ ...form, lowStockThreshold: Number(event.target.value) })} />
        </Field>
        <Field label="تليفون المحل">
          <Input dir="ltr" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        </Field>
        <Field label="العنوان">
          <Input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} />
        </Field>
      </div>
      <Button variant="primary" busy={busy} className="mt-5" onClick={async () => (await run(() => api('/settings/store', { method: 'PUT', body: form }), 'اتحفظت الإعدادات')) && mutate()}>
        حفظ الإعدادات
      </Button>
    </Section>
  );
}

interface WooView {
  enabled: boolean;
  url: string;
  consumerKey: string;
  webhookSecret: string;
  hasConsumerSecret: boolean;
}

interface SyncState {
  pending: number;
  failed: number;
  recent: { id: string; type: string; status: string; lastError: string | null; createdAt: string }[];
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const notify = useToast();
  return (
    <div>
      <p className="mb-1 text-sm font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <code dir="ltr" className="min-w-0 flex-1 truncate rounded-tag bg-canvas px-3 py-2 text-sm">{value}</code>
        <Button size="sm" aria-label={`انسخ ${label}`} onClick={() => navigator.clipboard.writeText(value).then(() => notify('اتنسخ'))}>
          <Copy className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function WooSection() {
  const notify = useToast();
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<WooView>('/settings/woo', fetcher);
  const { data: sync, mutate: reloadSync } = useSWR<SyncState>('/sync/jobs', fetcher, { refreshInterval: 15_000 });
  const [form, setForm] = useState({ enabled: false, url: '', consumerKey: '', consumerSecret: '' });
  useEffect(() => {
    if (data) setForm({ enabled: data.enabled, url: data.url, consumerKey: data.consumerKey, consumerSecret: '' });
  }, [data]);
  if (!data) return <Loading />;

  const save = async () => (await run(() => api('/settings/woo', { method: 'PUT', body: form }), 'اتحفظت بيانات الربط')) && mutate();

  async function test() {
    const result = await run(() => api<{ version: string | null }>('/woo/test', { method: 'POST' }));
    if (result) notify(`الاتصال شغال${result.version ? ` — WooCommerce ${result.version}` : ''}`);
  }

  async function importCatalogue() {
    const result = await run(() => api<{ products: number; variants: number; skipped: number }>('/woo/import', { method: 'POST' }));
    if (result) notify(`اتسحب ${result.products} موديل و${result.variants} قطعة جديدة${result.skipped ? ` — ${result.skipped} منتج بسيط اتساب` : ''}`);
  }

  async function pushAll() {
    const result = await run(() => api<{ queued: number }>('/woo/push-all', { method: 'POST' }));
    if (result) {
      notify(`${result.queued} موديل في طابور الإرسال للموقع`);
      reloadSync();
    }
  }

  return (
    <Section title="ربط موقع WordPress" description="أي تغيير في المخزون هنا بيتبعت للموقع، وأي طلب على الموقع بيتخصم من هنا.">
      <div className="space-y-4">
        <Field label="رابط الموقع">
          <Input dir="ltr" placeholder="https://example.com" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Consumer key" hint="من WooCommerce ← الإعدادات ← متقدم ← REST API، بصلاحية قراءة وكتابة.">
            <Input dir="ltr" autoComplete="off" value={form.consumerKey} onChange={(event) => setForm({ ...form, consumerKey: event.target.value })} />
          </Field>
          <Field label="Consumer secret" hint={data.hasConsumerSecret ? 'محفوظ. اكتب قيمة جديدة لو عايز تغيّره.' : undefined}>
            <Input dir="ltr" type="password" autoComplete="off" placeholder={data.hasConsumerSecret ? '••••••••' : ''} value={form.consumerSecret} onChange={(event) => setForm({ ...form, consumerSecret: event.target.value })} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} className="size-5 accent-denim" />
          شغّل المزامنة مع الموقع
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" busy={busy} onClick={save}>
            حفظ بيانات الربط
          </Button>
          <Button busy={busy} disabled={!data.hasConsumerSecret} onClick={test}>
            اختبر الاتصال
          </Button>
          <Button busy={busy} disabled={!data.hasConsumerSecret} onClick={importCatalogue}>
            اسحب المنتجات من الموقع
          </Button>
          <Button busy={busy} disabled={!data.enabled} onClick={pushAll}>
            ابعت كل الموديلات للموقع
          </Button>
        </div>

        {data.webhookSecret && (
          <div className="space-y-3 rounded-tag border border-line p-4">
            <p className="text-sm text-muted">
              عشان طلبات الموقع توصل هنا: من WooCommerce ← الإعدادات ← متقدم ← Webhooks ضيف webhook لكل من Order created و Order updated و Product updated بالبيانات دي.
            </p>
            <CopyRow label="Delivery URL" value={`${API_URL}/api/public/webhooks/woocommerce`} />
            <CopyRow label="Secret" value={data.webhookSecret} />
          </div>
        )}

        {sync && (
          <div className="border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium">طابور المزامنة</p>
              <Badge tone={sync.pending > 0 ? 'denim' : 'neutral'}>{num(sync.pending)} مستني</Badge>
              {sync.failed > 0 && <Badge tone="alert">{num(sync.failed)} فشل</Badge>}
              {sync.failed > 0 && (
                <Button size="sm" variant="quiet" onClick={async () => (await run(() => api('/sync/retry', { method: 'POST' }), 'هيتجرّبوا تاني')) && reloadSync()}>
                  جرّب اللي فشل تاني
                </Button>
              )}
            </div>
            {sync.pending > 0 && !data.enabled && <p className="mt-2 text-sm text-muted">التغييرات محفوظة في الطابور وهتتبعت أول ما المزامنة تشتغل.</p>}
            {sync.recent.filter((job) => job.lastError).slice(0, 3).map((job) => (
              <p key={job.id} dir="ltr" className="mt-2 truncate rounded-tag bg-selvedge-soft px-3 py-1.5 text-start text-xs text-selvedge">
                {job.lastError}
              </p>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  active: boolean;
  lastUsedAt: string | null;
  key?: string;
}

function ApiKeysSection() {
  const { busy, run } = useAction();
  const { data: keys, mutate } = useSWR<ApiKeyRow[]>('/api-keys', fetcher);
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<ApiKeyRow | null>(null);

  async function create() {
    const created = await run(() => api<ApiKeyRow>('/api-keys', { body: { name } }));
    if (created) {
      setFresh(created);
      setName('');
      mutate();
    }
  }

  return (
    <Section title="مفاتيح الـ API" description="لأي موقع أو تطبيق تاني محتاج يقرا المنتجات والمخزون أو يبعت طلبات.">
      {fresh?.key && (
        <div className="mb-4 rounded-tag border border-ok/40 bg-ok-soft p-4">
          <p className="mb-2 text-sm font-medium text-ok">انسخ المفتاح دلوقتي — مش هيظهر تاني.</p>
          <CopyRow label={fresh.name} value={fresh.key} />
        </div>
      )}
      {!keys ? (
        <Loading />
      ) : keys.filter((key) => key.active).length === 0 ? (
        <p className="text-muted">لسه مفيش مفاتيح.</p>
      ) : (
        <ul className="divide-y divide-line">
          {keys.filter((key) => key.active).map((key) => (
            <li key={key.id} className="flex items-center gap-3 py-2.5">
              <span className="flex-1 font-medium">{key.name}</span>
              <code dir="ltr" className="text-sm text-muted">{key.prefix}…</code>
              <span className="hidden text-sm text-muted sm:block">{key.lastUsedAt ? `آخر استخدام ${formatDateTime(key.lastUsedAt)}` : 'لسه متستخدمش'}</span>
              <Button size="sm" variant="danger" onClick={async () => window.confirm(`توقف مفتاح "${key.name}"؟ أي موقع بيستخدمه هيقف.`) && (await run(() => api(`/api-keys/${key.id}`, { method: 'DELETE' }).then(() => true), 'اتوقف المفتاح')) && mutate()}>
                إيقاف
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex max-w-md items-end gap-2">
        <div className="flex-1">
          <Field label="اسم المفتاح">
            <Input placeholder="مثلاً: الموقع الجديد" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        </div>
        <Button busy={busy} disabled={name.trim().length < 2} onClick={create}>
          أنشئ مفتاح
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted">
        الـ endpoints: <code dir="ltr" className="rounded-tag bg-canvas px-1.5">{API_URL}/api/public/v1</code> — التفاصيل في ملف README.
      </p>
    </Section>
  );
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'CASHIER';
  active: boolean;
}

function UsersSection() {
  const me = useUser();
  const { busy, run } = useAction();
  const { data: users, mutate } = useSWR<UserRow[]>('/users', fetcher);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'CASHIER' });

  async function create() {
    if (await run(() => api('/users', { body: form }), 'اتضاف الحساب')) {
      setForm({ name: '', email: '', password: '', role: 'CASHIER' });
      mutate();
    }
  }

  return (
    <Section title="حسابات الموظفين">
      {!users ? (
        <Loading />
      ) : users.length === 0 ? (
        <Empty title="مفيش حسابات" />
      ) : (
        <ul className="divide-y divide-line">
          {users.map((user) => (
            <li key={user.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{user.name}</p>
                <p dir="ltr" className="truncate text-end text-sm text-muted">{user.email}</p>
              </div>
              <Badge tone={user.role === 'ADMIN' ? 'denim' : 'neutral'}>{user.role === 'ADMIN' ? 'مدير' : 'كاشير'}</Badge>
              {user.id !== me.id && (
                <Button size="sm" variant={user.active ? 'danger' : 'secondary'} onClick={async () => (await run(() => api(`/users/${user.id}`, { method: 'PATCH', body: { active: !user.active } }), user.active ? 'اتوقف الحساب' : 'اتفعّل الحساب')) && mutate()}>
                  {user.active ? 'إيقاف' : 'تفعيل'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 grid gap-3 border-t border-line pt-5 sm:grid-cols-2">
        <Field label="الاسم">
          <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <Field label="البريد الإلكتروني">
          <Input dir="ltr" type="email" autoComplete="off" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
        </Field>
        <Field label="كلمة المرور" hint="8 حروف على الأقل.">
          <Input dir="ltr" type="password" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
        </Field>
        <Field label="الصلاحية">
          <Select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
            <option value="CASHIER">كاشير — بيع وطلبات</option>
            <option value="ADMIN">مدير — كل حاجة</option>
          </Select>
        </Field>
      </div>
      <Button busy={busy} className="mt-4" disabled={form.name.trim().length < 2 || form.password.length < 8 || !form.email.includes('@')} onClick={create}>
        أضف الحساب
      </Button>
    </Section>
  );
}
