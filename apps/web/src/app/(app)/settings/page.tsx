'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Copy } from 'lucide-react';
import { api, fetcher, uploadAvatar } from '@/lib/api';
import { formatDateTime, num } from '@/lib/format';
import { roleLabels, type LoyaltySettings, type PermissionSettings, type ReturnSettings, type Role, type StoreSettings } from '@/lib/types';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Panel, Select, cx, useAction, useToast } from '@/components/ui';
import { useUser } from '@/components/shell';
import { Avatar } from '@/components/avatar';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function SettingsPage() {
  const user = useUser();
  const [section, setSection] = useState('store');
  // Other screens link straight to a section.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('s');
    if (wanted && sections.some((entry) => entry.key === wanted)) setSection(wanted);
  }, []);
  if (user.id && !user.capabilities.includes('settings')) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="الإعدادات لصاحب المحل فقط." />
      </div>
    );
  }
  const Current = sections.find((entry) => entry.key === section)?.view ?? StoreSection;
  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader title="الإعدادات والربط" description="سياسة المرتجع، الصلاحيات والكوبونات، ربط موقع WordPress، الحسابات، والنسخ الاحتياطي." />
      <div className="grid gap-4 lg:h-[calc(100dvh-12.6rem)] lg:min-h-80 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <Panel className="lg:overflow-y-auto">
          <ul className="flex gap-1 overflow-x-auto p-2 lg:block lg:space-y-0.5" aria-label="أقسام الإعدادات">
            {sections.map((entry) => (
              <li key={entry.key} className="shrink-0">
                <button
                  type="button"
                  aria-current={section === entry.key}
                  onClick={() => setSection(entry.key)}
                  className={cx('flex h-11 w-full items-center rounded-tag px-3.5 text-start text-[14.5px] font-semibold whitespace-nowrap transition-colors', section === entry.key ? 'bg-denim-soft text-denim-strong' : 'text-body hover:bg-hover')}
                >
                  {entry.label}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="min-h-0 lg:overflow-y-auto lg:pe-1">
          <Current />
        </div>
      </div>
    </div>
  );
}

const sections = [
  { key: 'store', label: 'المحل والضريبة', view: StoreSection },
  { key: 'returns', label: 'المرتجع والاستبدال', view: ReturnsSection },
  { key: 'permissions', label: 'حدود الكاشير', view: PermissionsSection },
  { key: 'loyalty', label: 'نقاط الولاء', view: LoyaltySection },
  { key: 'coupons', label: 'الكوبونات', view: CouponsSection },
  { key: 'woo', label: 'ربط WordPress', view: WooSection },
  { key: 'tryon', label: 'الطقم على موديل', view: TryOnSection },
  { key: 'messages', label: 'رسائل واتساب', view: MessagesSection },
  { key: 'api', label: 'مفاتيح الـ API', view: ApiKeysSection },
  { key: 'users', label: 'حسابات الموظفين', view: UsersSection },
  { key: 'backups', label: 'النسخ الاحتياطي', view: BackupsSection },
];

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Panel>
      <div className="border-b border-line px-6 py-5">
        <h2 className="text-[18px] font-semibold text-ink">{title}</h2>
        {description && <p className="mt-1 text-[14px] text-muted">{description}</p>}
      </div>
      <div className="p-6">{children}</div>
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
    <Section title="المحل، المرتجع، والضريبة">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="فترة المرتجع (بالأيام)" hint="الطلب بيفضل معلّق المدة دي بعد التسليم وبعدها بيتقفل لوحده.">
          <Input type="number" min={0} max={90} dir="ltr" value={form.returnDays} onChange={(event) => setForm({ ...form, returnDays: Number(event.target.value) })} />
        </Field>
        <Field label="تنبيه قرب النفاد عند" hint="المقاس اللي كميته توصل للرقم ده أو أقل بيظهر في الرئيسية.">
          <Input type="number" min={0} max={50} dir="ltr" value={form.lowStockThreshold} onChange={(event) => setForm({ ...form, lowStockThreshold: Number(event.target.value) })} />
        </Field>
        <Field label="تنبيه «عليه طلب» عند بيع" hint="موديل اتباع منه العدد ده في يوم واحد بيطلع تنبيه إنه يتطلب من المصنع.">
          <Input type="number" min={1} max={500} dir="ltr" value={form.fastSellPieces ?? 5} onChange={(event) => setForm({ ...form, fastSellPieces: Number(event.target.value) })} />
        </Field>
        <Field label="تنبيه «فاضل آخر قطع» عند" hint="الموديل اللي فاضل منه العدد ده أو أقل، بكل مقاساته.">
          <Input type="number" min={0} max={500} dir="ltr" value={form.lowModelPieces ?? 5} onChange={(event) => setForm({ ...form, lowModelPieces: Number(event.target.value) })} />
        </Field>
        <Field label="البضاعة الراكدة بعد (يوم)" hint="موديل في المخزن ومتباعش منه حاجة المدة دي.">
          <Input type="number" min={7} max={720} dir="ltr" value={form.staleDays ?? 60} onChange={(event) => setForm({ ...form, staleDays: Number(event.target.value) })} />
        </Field>
        <Field label="ضريبة القيمة المضافة (%)" hint="الأسعار شاملة الضريبة. اكتب 14 عشان تظهر في الفاتورة، أو 0 لو المحل مش مسجّل.">
          <Input type="number" min={0} max={50} dir="ltr" value={form.vatPercent} onChange={(event) => setForm({ ...form, vatPercent: Number(event.target.value) })} />
        </Field>
        <Field label="هدف المبيعات الشهري (ج.م)" hint="بيظهر في الرئيسية كنسبة من المبيعات الفعلية للشهر.">
          <Input type="number" min={0} dir="ltr" value={form.monthlyTarget} onChange={(event) => setForm({ ...form, monthlyTarget: Number(event.target.value) })} />
        </Field>
        <Field label="رقم التسجيل الضريبي">
          <Input dir="ltr" value={form.taxNumber} onChange={(event) => setForm({ ...form, taxNumber: event.target.value })} />
        </Field>
        <Field label="تليفون المحل">
          <Input dir="ltr" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        </Field>
        <Field label="العنوان">
          <Input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} />
        </Field>
      </div>
      <h3 className="mt-6 mb-3 text-[15px] font-semibold text-ink">الرسيد</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الاسم أعلى الرسيد" hint="بيتطبع بخط كبير لوحده. لو فاضي بيتكتب اسم المحل.">
          <Input dir="ltr" placeholder="VERO" value={form.receiptTitle ?? ''} onChange={(event) => setForm({ ...form, receiptTitle: event.target.value })} />
        </Field>
        <Field label="لينك صفحة المحل" hint="بيتطبع على الرسيد كرمز QR العميل يصوّره بموبايله. سيبه فاضي لو مش عايزه.">
          <Input dir="ltr" placeholder="https://facebook.com/..." value={form.socialUrl ?? ''} onChange={(event) => setForm({ ...form, socialUrl: event.target.value })} />
        </Field>
        <Field label="الكلام اللي فوق الرمز">
          <Input placeholder="تابعونا على فيسبوك" value={form.socialLabel ?? ''} onChange={(event) => setForm({ ...form, socialLabel: event.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="سطر سياسة الاسترجاع في آخر الرسيد" hint="مثلاً: لا يوجد استرجاع والاستبدال خلال 7 أيام. لو فاضي بيتكتب حسب فترة المرتجع.">
            <Input value={form.receiptNote ?? ''} onChange={(event) => setForm({ ...form, receiptNote: event.target.value })} />
          </Field>
        </div>
      </div>
      <Button variant="primary" busy={busy} className="mt-5" onClick={async () => (await run(() => api('/settings/store', { method: 'PUT', body: form }), 'اتحفظت الإعدادات')) && mutate()}>
        حفظ الإعدادات
      </Button>
    </Section>
  );
}

interface TryOnView {
  enabled: boolean;
  model: string;
  figure: 'man' | 'woman';
  dailyLimit: number;
  hasApiKey: boolean;
  today: number;
  saved: number;
}

function TryOnSection() {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<TryOnView>('/settings/tryon', fetcher);
  const [form, setForm] = useState({ enabled: false, apiKey: '', model: '', figure: 'man' as 'man' | 'woman', dailyLimit: 100 });
  useEffect(() => {
    if (data) setForm({ enabled: data.enabled, apiKey: '', model: data.model, figure: data.figure, dailyLimit: data.dailyLimit });
  }, [data]);
  if (!data) return <Loading />;

  return (
    <Section title="عرض الطقم على موديل" description="في شاشة العميل «نسّق طقمك»: القطع المختارة تُعرض على موديل كامل في صورة واحدة. كل طقم جديد يُحسب على مفتاح المحل لدى خدمة الصور، والطقم الذي سبق تصويره يُعرض من النسخة المحفوظة بلا تكلفة.">
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="مفتاح خدمة الصور (Gemini API)" hint={data.hasApiKey ? 'محفوظ. أدخل قيمة جديدة لتغييره.' : 'من Google AI Studio، بحساب مفعّل عليه الدفع.'}>
            <Input dir="ltr" type="password" autoComplete="off" placeholder={data.hasApiKey ? '••••••••' : ''} value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} />
          </Field>
          <Field label="النموذج">
            <Input dir="ltr" value={form.model} onChange={(event) => setForm({ ...form, model: event.target.value })} />
          </Field>
          <Field label="الموديل">
            <Select value={form.figure} onChange={(event) => setForm({ ...form, figure: event.target.value as 'man' | 'woman' })}>
              <option value="man">رجل</option>
              <option value="woman">سيدة</option>
            </Select>
          </Field>
          <Field label="أقصى عدد صور جديدة في اليوم" hint="بعده يُعرض الطقم بصور القطع حتى اليوم التالي.">
            <Input type="number" min={1} max={2000} dir="ltr" value={form.dailyLimit} onChange={(event) => setForm({ ...form, dailyLimit: Number(event.target.value) })} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} className="size-5 accent-denim" />
          تشغيل العرض على موديل في شاشة العميل
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" busy={busy} onClick={async () => (await run(() => api('/settings/tryon', { method: 'PUT', body: form }), 'تم حفظ الإعدادات')) && mutate()}>
            حفظ
          </Button>
          <Badge tone="denim">{num(data.today)} صورة جديدة اليوم</Badge>
          <Badge tone="neutral">{num(data.saved)} طقم محفوظ</Badge>
        </div>
      </div>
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
        <Button size="sm" aria-label={`انسخ ${label}`} onClick={() => navigator.clipboard?.writeText(value).then(() => notify('اتنسخ'))}>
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
  role: Role;
  active: boolean;
  avatarUrl: string | null;
  commissionPercent: string;
}

/** Buttons to set or remove a staff member's photo. */
function PhotoActions({ user, onSaved }: { user: UserRow; onSaved: () => void }) {
  const { busy, run } = useAction();
  return (
    <div className="flex items-center gap-1" aria-busy={busy}>
      <label className="cursor-pointer rounded-[8px] px-2.5 py-1 text-[13px] font-medium text-denim hover:bg-hover has-focus-visible:outline-2 has-focus-visible:outline-denim">
        {user.avatarUrl ? 'غيّر الصورة' : 'حط صورة'}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label={`صورة ${user.name}`}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file && (await run(() => uploadAvatar(user.id, file), 'اتحطت الصورة'))) onSaved();
          }}
        />
      </label>
      {user.avatarUrl && (
        <button
          type="button"
          className="rounded-[8px] px-2.5 py-1 text-[13px] text-muted hover:bg-hover hover:text-selvedge"
          onClick={async () => (await run(() => api(`/users/${user.id}/avatar`, { method: 'DELETE' }), 'اتشالت الصورة')) && onSaved()}
        >
          شيل الصورة
        </button>
      )}
    </div>
  );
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
            <li key={user.id} className="flex items-center gap-3 py-3">
              <Avatar name={user.name} src={user.avatarUrl} className="size-11" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{user.name}</p>
                <p dir="ltr" className="truncate text-end text-sm text-muted">{user.email}</p>
              </div>
              <PhotoActions user={user} onSaved={() => mutate()} />
              <label className="flex items-center gap-1.5 text-[13.5px] text-muted">
                عمولة
                <Input
                  key={user.commissionPercent}
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  dir="ltr"
                  className="h-9 w-16 px-2"
                  aria-label={`نسبة عمولة ${user.name}`}
                  defaultValue={Number(user.commissionPercent)}
                  onBlur={async (event) => {
                    const value = Number(event.target.value);
                    if (value !== Number(user.commissionPercent) && value >= 0 && value <= 100) (await run(() => api(`/users/${user.id}`, { method: 'PATCH', body: { commissionPercent: value } }), 'اتحفظت نسبة العمولة')) && mutate();
                  }}
                />
                %
              </label>
              <Badge tone={user.role === 'CASHIER' ? 'neutral' : 'denim'}>{roleLabels[user.role]}</Badge>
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
            <option value="CASHIER">كاشير — بيع وطلبات، بحدود الخصم والمرتجع</option>
            <option value="STOCK">أمين مخزن — موديلات وجرد ومشتريات، من غير بيع</option>
            <option value="MANAGER">مدير — كل الشغل اليومي والتقارير، من غير الإعدادات</option>
            <option value="ADMIN">صاحب المحل — كل حاجة</option>
          </Select>
        </Field>
      </div>
      <Button busy={busy} className="mt-4" disabled={form.name.trim().length < 2 || form.password.length < 8 || !form.email.includes('@')} onClick={create}>
        أضف الحساب
      </Button>
    </Section>
  );
}

function LoyaltySection() {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<LoyaltySettings>('/settings/loyalty', fetcher);
  const [form, setForm] = useState<LoyaltySettings | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!form) return null;
  return (
    <Section title="نقاط الولاء" description="العميل المسجّل برقم موبايله بيكسب نقاط على كل فاتورة، ويصرفها خصم في فاتورة بعدها.">
      <label className="flex items-center gap-3">
        <input type="checkbox" className="size-4 accent-denim" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />
        <span className="font-medium text-ink">تفعيل نقاط الولاء</span>
      </label>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="كل كام جنيه بنقطة" hint="مثلاً 100: فاتورة بـ 850 تكسّب 8 نقط.">
          <Input type="number" min={1} dir="ltr" value={form.spendPerPoint} onChange={(event) => setForm({ ...form, spendPerPoint: Number(event.target.value) })} />
        </Field>
        <Field label="قيمة النقطة بالجنيه" hint="اللي بيتخصم عن كل نقطة وقت الصرف.">
          <Input type="number" min={0} step="0.25" dir="ltr" value={form.pointValue} onChange={(event) => setForm({ ...form, pointValue: Number(event.target.value) })} />
        </Field>
        <Field label="أقل عدد نقط يتصرف">
          <Input type="number" min={1} dir="ltr" value={form.minRedeem} onChange={(event) => setForm({ ...form, minRedeem: Number(event.target.value) })} />
        </Field>
        <Field label="أقصى نسبة من الفاتورة تتدفع بالنقاط" hint="مثلاً 50: فاتورة بـ 1000 يتخصم منها بالنقاط 500 بحد أقصى.">
          <Input type="number" min={1} max={100} dir="ltr" value={form.maxRedeemPercent} onChange={(event) => setForm({ ...form, maxRedeemPercent: Number(event.target.value) })} />
        </Field>
        <Field label="نقاط ترحيب بأول فاتورة" hint="صفر لو مش عايز نقاط ترحيب.">
          <Input type="number" min={0} dir="ltr" value={form.welcomePoints} onChange={(event) => setForm({ ...form, welcomePoints: Number(event.target.value) })} />
        </Field>
      </div>
      <h3 className="mt-6 mb-1 font-semibold text-ink">المستويات</h3>
      <p className="mb-3 text-[13.5px] text-muted">العميل بيطلع مستوى لما مجموع النقاط اللي كسبها يوصل للحد، وكل مستوى بيضرب النقاط اللي بيكسبها.</p>
      <ul className="space-y-2">
        {form.tiers.map((tier, index) => {
          const change = (patch: Partial<LoyaltySettings['tiers'][number]>) => setForm({ ...form, tiers: form.tiers.map((other, at) => (at === index ? { ...other, ...patch } : other)) });
          return (
            <li key={index} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_2.5rem] items-end gap-2">
              <Field label={index === 0 ? 'اسم المستوى' : ''}>
                <Input aria-label="اسم المستوى" value={tier.name} maxLength={30} onChange={(event) => change({ name: event.target.value })} />
              </Field>
              <Field label={index === 0 ? 'يبدأ من (نقطة)' : ''}>
                <Input aria-label="يبدأ من عدد نقاط" type="number" min={0} dir="ltr" disabled={index === 0} value={tier.minPoints} onChange={(event) => change({ minPoints: Number(event.target.value) })} />
              </Field>
              <Field label={index === 0 ? 'مضاعف الكسب' : ''}>
                <Input aria-label="مضاعف الكسب" type="number" min={1} step="0.25" dir="ltr" value={tier.multiplier} onChange={(event) => change({ multiplier: Number(event.target.value) })} />
              </Field>
              <Button variant="quiet" aria-label={`احذف مستوى ${tier.name}`} disabled={index === 0} onClick={() => setForm({ ...form, tiers: form.tiers.filter((_, at) => at !== index) })}>
                ×
              </Button>
            </li>
          );
        })}
      </ul>
      {form.tiers.length < 6 && (
        <Button size="sm" className="mt-3" onClick={() => setForm({ ...form, tiers: [...form.tiers, { name: '', minPoints: (form.tiers.at(-1)?.minPoints ?? 0) + 500, multiplier: (form.tiers.at(-1)?.multiplier ?? 1) + 0.25 }] })}>
          مستوى جديد
        </Button>
      )}
      <div>
        <Button
          variant="primary"
          busy={busy}
          className="mt-5"
          disabled={!(form.spendPerPoint > 0) || !(form.pointValue > 0) || !(form.minRedeem >= 1) || !(form.maxRedeemPercent >= 1 && form.maxRedeemPercent <= 100) || form.tiers.some((tier) => !tier.name.trim() || !(tier.multiplier >= 1))}
          onClick={async () => (await run(() => api('/settings/loyalty', { method: 'PUT', body: form }), 'اتحفظت إعدادات النقاط')) && mutate()}
        >
          حفظ
        </Button>
      </div>
    </Section>
  );
}

function ReturnsSection() {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<ReturnSettings>('/settings/returns', fetcher);
  const [form, setForm] = useState<ReturnSettings | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!form) return <Loading />;

  return (
    <Section title="شروط المرتجع والاستبدال" description="الكاشير بيشوف الشروط دي وهو بيعمل مرتجع، والسيستم بيرفض اللي يخالفها. حساب المدير وصاحب المحل يقدر يعدّيها لو فيه استثناء.">
      <div className="space-y-4">
        <div className="grid max-w-md grid-cols-2 gap-4">
          <Field label="الاستبدال خلال (يوم)" hint="صفر يعني مفيش استبدال.">
            <Input type="number" min={0} max={365} dir="ltr" value={form.exchangeDays} onChange={(event) => setForm({ ...form, exchangeDays: Number(event.target.value) })} />
          </Field>
          <Field label="استرجاع الفلوس خلال (يوم)">
            <Input type="number" min={0} max={365} dir="ltr" disabled={!form.refundAllowed} value={form.refundDays} onChange={(event) => setForm({ ...form, refundDays: Number(event.target.value) })} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-5 accent-denim" checked={form.refundAllowed} onChange={(event) => setForm({ ...form, refundAllowed: event.target.checked })} />
          المحل بيرجّع فلوس (لو مقفولة يبقى استبدال بس)
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-5 accent-denim" checked={form.discountedReturnable} onChange={(event) => setForm({ ...form, discountedReturnable: event.target.checked })} />
          القطع اللي اتباعت بخصم ينفع ترجع
        </label>
        <Button variant="primary" busy={busy} onClick={async () => (await run(() => api('/settings/returns', { method: 'PUT', body: form }), 'اتحفظت شروط المرتجع')) && mutate()}>
          حفظ الشروط
        </Button>
      </div>
    </Section>
  );
}

function PermissionsSection() {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<PermissionSettings>('/settings/permissions', fetcher);
  const [form, setForm] = useState<PermissionSettings | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!form) return <Loading />;

  return (
    <Section title="حدود الكاشير" description="الحدود دي على حسابات الكاشير بس. المدير وصاحب المحل مش عليهم حدود، والكاشير عمره ما بيشوف تكلفة البضاعة.">
      <div className="space-y-4">
        <div className="max-w-xs">
          <Field label="أقصى خصم يدوي (%)" hint="أكتر من كده الفاتورة بتترفض ومحتاجة حساب المدير.">
            <Input type="number" min={0} max={100} dir="ltr" value={form.cashierMaxDiscountPercent} onChange={(event) => setForm({ ...form, cashierMaxDiscountPercent: Number(event.target.value) })} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-5 accent-denim" checked={form.cashierCanRefund} onChange={(event) => setForm({ ...form, cashierCanRefund: event.target.checked })} />
          يقدر يعمل مرتجع واستبدال لفواتير المحل
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-5 accent-denim" checked={form.cashierCanCancelOrders} onChange={(event) => setForm({ ...form, cashierCanCancelOrders: event.target.checked })} />
          يقدر يلغي طلبات الأونلاين
        </label>
        <Button variant="primary" busy={busy} onClick={async () => (await run(() => api('/settings/permissions', { method: 'PUT', body: form }), 'اتحفظت الصلاحيات')) && mutate()}>
          حفظ الصلاحيات
        </Button>
      </div>
    </Section>
  );
}

interface Coupon {
  id: string;
  code: string;
  type: 'PERCENT' | 'AMOUNT';
  value: string;
  minTotal: string;
  webAuto: boolean;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  active: boolean;
}

function CouponsSection() {
  const { busy, run } = useAction();
  const { data: coupons, mutate } = useSWR<Coupon[]>('/coupons', fetcher);
  const [form, setForm] = useState({ code: '', type: 'PERCENT', value: '', minTotal: '', maxUses: '', expiresAt: '', webAuto: false });

  async function create() {
    const created = await run(
      () =>
        api('/coupons', {
          body: {
            code: form.code,
            type: form.type,
            value: Number(form.value),
            minTotal: Number(form.minTotal) || 0,
            webAuto: form.webAuto,
            maxUses: form.maxUses ? Number(form.maxUses) : null,
            expiresAt: form.expiresAt || null,
          },
        }),
      'اتعمل الكوبون',
    );
    if (created) {
      setForm({ code: '', type: 'PERCENT', value: '', minTotal: '', maxUses: '', expiresAt: '', webAuto: false });
      mutate();
    }
  }

  return (
    <Section title="الكوبونات" description="كود خصم الكاشير بيكتبه في الفاتورة. للتخفيض على موديل بعينه استخدم «سعر العرض» في بيانات الموديل.">
      {!coupons ? (
        <Loading />
      ) : coupons.length === 0 ? (
        <p className="text-muted">لسه مفيش كوبونات.</p>
      ) : (
        <ul className="divide-y divide-line">
          {coupons.map((coupon) => (
            <li key={coupon.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
              <code dir="ltr" className="font-display font-semibold">{coupon.code}</code>
              <span className="flex-1 text-sm text-muted">
                {coupon.webAuto && <strong>عرض تلقائي للموقع · </strong>}
                خصم <span className="num text-ink">{coupon.type === 'PERCENT' ? `${Number(coupon.value)}%` : `${num(coupon.value)} ج.م`}</span>
                {Number(coupon.minTotal) > 0 && <> على فاتورة <span className="num">{num(coupon.minTotal)}</span> أو أكتر</>}
                {coupon.expiresAt && <> — لحد <span className="num">{formatDateTime(coupon.expiresAt)}</span></>}
              </span>
              <span className="text-sm text-muted">
                اتستخدم <span className="num">{num(coupon.usedCount)}</span>
                {coupon.maxUses !== null && <> من <span className="num">{num(coupon.maxUses)}</span></>}
              </span>
              <Button size="sm" variant={coupon.active ? 'danger' : 'secondary'} onClick={async () => (await run(() => api(`/coupons/${coupon.id}`, { method: 'PATCH', body: { active: !coupon.active } }), coupon.active ? 'اتوقف الكوبون' : 'اتفعّل الكوبون')) && mutate()}>
                {coupon.active ? 'إيقاف' : 'تفعيل'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 grid gap-3 border-t border-line pt-5 sm:grid-cols-3">
        <Field label="الكود">
          <Input dir="ltr" placeholder="SUMMER15" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} />
        </Field>
        <Field label="نوع الخصم">
          <Select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
            <option value="PERCENT">نسبة %</option>
            <option value="AMOUNT">مبلغ ثابت</option>
          </Select>
        </Field>
        <Field label={form.type === 'PERCENT' ? 'النسبة' : 'المبلغ'}>
          <Input type="number" min={0} dir="ltr" value={form.value} onChange={(event) => setForm({ ...form, value: event.target.value })} />
        </Field>
        <Field label="أقل فاتورة">
          <Input type="number" min={0} dir="ltr" placeholder="0" value={form.minTotal} onChange={(event) => setForm({ ...form, minTotal: event.target.value })} />
        </Field>
        <Field label="أقصى عدد مرات" hint="فاضي = من غير حد.">
          <Input type="number" min={1} dir="ltr" value={form.maxUses} onChange={(event) => setForm({ ...form, maxUses: event.target.value })} />
        </Field>
        <Field label="آخر يوم" hint="فاضي = مفتوح.">
          <Input type="date" dir="ltr" value={form.expiresAt} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} />
        </Field>
      </div>
      <label className="mt-4 flex gap-2 text-sm"><input type="checkbox" checked={form.webAuto} onChange={e=>setForm({...form,webAuto:e.target.checked})} />
        تطبيق العرض تلقائيًا على الموقع عند بلوغ الحد الأدنى. الموقع يختار أكبر خصم بدون جمع كوبونين.
      </label>
      <Button busy={busy} className="mt-4" disabled={form.code.trim().length < 3 || !(Number(form.value) > 0)} onClick={create}>
        أنشئ الكوبون
      </Button>
    </Section>
  );
}

function MessagesSection() {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<{ shipped: string; delivered: string }>('/settings/messages', fetcher);
  const [form, setForm] = useState<{ shipped: string; delivered: string } | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!form) return <Loading />;
  const box = 'w-full rounded-tag border border-line bg-surface px-3 py-2 focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20';

  return (
    <Section title="رسائل واتساب للعملاء" description="القوالب دي للرسائل اليدوية من صفحة الطلب. محاكاة الإشعارات التلقائية لطلبات الموقع بتظهر في ملاحظات طلب WooCommerce بعد موافقة العميل.">
      <div className="space-y-4">
        <Field label="لما الطلب يخرج للشحن">
          <textarea rows={3} className={box} value={form.shipped} onChange={(event) => setForm({ ...form, shipped: event.target.value })} />
        </Field>
        <Field label="بعد التسليم (في فترة المرتجع)">
          <textarea rows={3} className={box} value={form.delivered} onChange={(event) => setForm({ ...form, delivered: event.target.value })} />
        </Field>
        <p className="text-sm text-muted">
          بتتبدّل لوحدها: <code dir="ltr">{'{name}'}</code> اسم العميل، <code dir="ltr">{'{number}'}</code> رقم الطلب، <code dir="ltr">{'{total}'}</code> الإجمالي، <code dir="ltr">{'{carrier}'}</code> شركة الشحن، <code dir="ltr">{'{tracking}'}</code> رقم التتبع.
        </p>
        <Button variant="primary" busy={busy} onClick={async () => (await run(() => api('/settings/messages', { method: 'PUT', body: form }), 'اتحفظت الرسائل')) && mutate()}>
          حفظ الرسائل
        </Button>
      </div>
    </Section>
  );
}

interface Backup {
  name: string;
  size: number;
  createdAt: string;
}

function BackupsSection() {
  const { busy, run } = useAction();
  const { data: backups, mutate } = useSWR<Backup[]>('/backups', fetcher);
  return (
    <Section title="النسخ الاحتياطي" description="نسخة من قاعدة البيانات والصور على السيرفر. آخر 14 نسخة بيتحفظوا.">
      {!backups ? (
        <Loading />
      ) : backups.length === 0 ? (
        <p className="text-muted">لسه مفيش نسخ احتياطية.</p>
      ) : (
        <ul className="divide-y divide-line">
          {backups.slice(0, 5).map((backup) => (
            <li key={backup.name} className="flex items-center gap-4 py-2.5">
              <span className="num flex-1">{formatDateTime(backup.createdAt)}</span>
              <code dir="ltr" className="hidden truncate text-sm text-muted sm:block">{backup.name}</code>
              <span dir="ltr" className="num text-sm text-muted">{(backup.size / 1024 / 1024).toFixed(1)} MB</span>
            </li>
          ))}
        </ul>
      )}
      <Button busy={busy} className="mt-4" onClick={async () => (await run(() => api('/backups', { method: 'POST' }), 'اتاخدت نسخة احتياطية')) && mutate()}>
        خد نسخة دلوقتي
      </Button>
      <p className="mt-3 text-sm text-muted">
        النسخ اليومي التلقائي بيشتغل لما <code dir="ltr">BACKUP_DIR</code> يتحدد في إعدادات السيرفر. النسخ دي على نفس السيرفر — انقلها لمكان تاني كل فترة.
      </p>
    </Section>
  );
}
