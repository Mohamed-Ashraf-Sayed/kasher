'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Plus, Trash2 } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, num } from '@/lib/format';
import type { Carrier } from '@/lib/types';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Select, useAction } from '@/components/ui';
import { useUser } from '@/components/shell';

const adapterLabels: Record<Carrier['adapter'], string> = {
  MANUAL: 'رقم التتبع بيتكتب يدوي',
  URGENT: 'Urgent',
  JNT: 'J&T Express',
};

export default function ShippingPage() {
  const isAdmin = useUser().role === 'ADMIN';
  const { data: carriers, mutate } = useSWR<Carrier[]>('/carriers', fetcher);
  const [editing, setEditing] = useState<Carrier | 'new' | null>(null);

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-8">
      <PageHeader
        title="شركات الشحن"
        description="الشركات اللي بتسلّملها الطلبات. تقدر تضيف أي شركة جديدة تتعاقد معاها من هنا."
        actions={
          isAdmin && (
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden />
              شركة شحن جديدة
            </Button>
          )
        }
      />
      {!carriers ? (
        <Loading />
      ) : carriers.length === 0 ? (
        <div className="rounded-tag border border-dashed border-line">
          <Empty title="لسه مفيش شركات شحن" hint="ضيف أول شركة عشان تقدر تسلّم طلبات الأونلاين." />
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {carriers.map((carrier) => (
            <li key={carrier.id} className="flex flex-col rounded-tag border border-line bg-surface p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">{carrier.name}</h2>
                  <p className="mt-0.5 text-sm text-muted">{adapterLabels[carrier.adapter]}</p>
                </div>
                <Badge tone={carrier.active ? 'ok' : 'neutral'}>{carrier.active ? 'مفعّلة' : 'متوقفة'}</Badge>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-y-2 text-sm">
                <dt className="text-muted">تكلفة الشحنة</dt>
                <dd className="num text-end font-medium">{egp(carrier.defaultFee)}</dd>
                <dt className="text-muted">شحنات اتسلّمتلها</dt>
                <dd className="num text-end font-medium">{num(carrier._count.shipments)}</dd>
                {carrier.phone && (
                  <>
                    <dt className="text-muted">تليفون المندوب</dt>
                    <dd className="num text-end font-medium">{carrier.phone}</dd>
                  </>
                )}
              </dl>
              {isAdmin && (
                <div className="mt-4 border-t border-line pt-3">
                  <Button size="sm" variant="quiet" onClick={() => setEditing(carrier)}>
                    تعديل البيانات
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <CarrierModal
          carrier={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            mutate();
          }}
        />
      )}
    </div>
  );
}

function CarrierModal({ carrier, onClose, onSaved }: { carrier: Carrier | null; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({
    name: carrier?.name ?? '',
    code: carrier?.code ?? '',
    adapter: carrier?.adapter ?? ('MANUAL' as Carrier['adapter']),
    active: carrier?.active ?? true,
    defaultFee: carrier ? String(Number(carrier.defaultFee)) : '',
    phone: carrier?.phone ?? '',
    trackingUrlTemplate: carrier?.trackingUrlTemplate ?? '',
    apiBaseUrl: carrier?.apiBaseUrl ?? '',
    notes: carrier?.notes ?? '',
  });
  const [credentials, setCredentials] = useState<[string, string][]>(Object.entries(carrier?.credentials ?? {}));
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  // The code identifies the carrier in reports; derive it from the name for new carriers.
  const code = carrier ? form.code : form.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `carrier-${Date.now().toString(36)}`;

  async function save() {
    const body = {
      ...form,
      code,
      defaultFee: Number(form.defaultFee) || 0,
      credentials: Object.fromEntries(credentials.filter(([key]) => key.trim()).map(([key, value]) => [key.trim(), value])),
    };
    const saved = await run(
      () => (carrier ? api(`/carriers/${carrier.id}`, { method: 'PATCH', body }) : api('/carriers', { body })),
      carrier ? 'اتحفظت بيانات الشركة' : 'اتضافت شركة الشحن',
    );
    if (saved) onSaved();
  }

  return (
    <Modal
      title={carrier ? `تعديل ${carrier.name}` : 'شركة شحن جديدة'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={form.name.trim().length < 2} onClick={save}>
            {carrier ? 'حفظ البيانات' : 'أضف الشركة'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="اسم الشركة">
            <Input value={form.name} onChange={(event) => set({ name: event.target.value })} />
          </Field>
          <Field label="تكلفة الشحنة">
            <Input type="number" min={0} dir="ltr" placeholder="0" value={form.defaultFee} onChange={(event) => set({ defaultFee: event.target.value })} />
          </Field>
          <Field label="تليفون المندوب">
            <Input dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => set({ phone: event.target.value })} />
          </Field>
          <Field label="طريقة الربط">
            <Select value={form.adapter} onChange={(event) => set({ adapter: event.target.value as Carrier['adapter'] })}>
              <option value="MANUAL">يدوي — أي شركة</option>
              <option value="URGENT">Urgent</option>
              <option value="JNT">J&T Express</option>
            </Select>
          </Field>
        </div>
        <Field label="رابط تتبع الشحنة" hint="اكتب {tracking} مكان رقم التتبع، عشان يتفتح من صفحة الطلب.">
          <Input dir="ltr" placeholder="https://example.com/track/{tracking}" value={form.trackingUrlTemplate} onChange={(event) => set({ trackingUrlTemplate: event.target.value })} />
        </Field>

        <details className="rounded-tag border border-line px-4 py-3" open={Boolean(form.apiBaseUrl || credentials.length)}>
          <summary className="cursor-pointer font-medium">بيانات الـ API من الشركة</summary>
          <div className="mt-3 space-y-3">
            <Field label="رابط الـ API">
              <Input dir="ltr" value={form.apiBaseUrl} onChange={(event) => set({ apiBaseUrl: event.target.value })} />
            </Field>
            {credentials.map(([key, value], index) => (
              <div key={index} className="flex items-center gap-2">
                <Input dir="ltr" aria-label="اسم الحقل" placeholder="api_key" value={key} onChange={(event) => setCredentials(credentials.map((pair, i) => (i === index ? [event.target.value, pair[1]] : pair)))} />
                <Input dir="ltr" aria-label="القيمة" type="password" autoComplete="off" value={value} onChange={(event) => setCredentials(credentials.map((pair, i) => (i === index ? [pair[0], event.target.value] : pair)))} />
                <button type="button" aria-label="شيل الحقل" onClick={() => setCredentials(credentials.filter((_, i) => i !== index))} className="p-2 text-muted hover:text-selvedge">
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            <Button size="sm" onClick={() => setCredentials([...credentials, ['', '']])}>
              <Plus className="size-4" aria-hidden />
              حقل جديد
            </Button>
          </div>
        </details>

        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={form.active} onChange={(event) => set({ active: event.target.checked })} className="size-5 accent-denim" />
          مفعّلة — تظهر وقت تسليم الطلبات
        </label>
      </div>
    </Modal>
  );
}
