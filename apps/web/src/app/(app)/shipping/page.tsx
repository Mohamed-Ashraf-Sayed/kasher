'use client';

import { useOnlinePayment } from '@/components/online-payment';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Plus, Trash2 } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, num } from '@/lib/format';
import type { Carrier } from '@/lib/types';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, Select, useAction } from '@/components/ui';
import { useUser } from '@/components/shell';

const adapterLabels: Record<Carrier['adapter'], string> = {
  MANUAL: 'رقم التتبع بيتكتب يدوي',
  URGENT: 'Urgent',
  JNT: 'J&T Express',
};

export default function ShippingPage() {
  const isAdmin = useUser().capabilities.includes('shipping');
  const { data: carriers, mutate } = useSWR<Carrier[]>('/carriers', fetcher);
  const [editing, setEditing] = useState<Carrier | 'new' | null>(null);
  const [settling, setSettling] = useState<Carrier | null>(null);

  return (
    <div className="px-4 pb-6 lg:px-0">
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
      <div className="xl:grid xl:h-[calc(100dvh-12.7rem)] xl:min-h-80 xl:grid-cols-2 xl:gap-4">
      {!carriers ? (
        <Loading />
      ) : carriers.length === 0 ? (
        <div className="rounded-card bg-surface shadow-xs">
          <Empty title="لسه مفيش شركات شحن" hint="ضيف أول شركة عشان تقدر تسلّم طلبات الأونلاين." />
        </div>
      ) : (
        <ul className="grid content-start gap-3 sm:grid-cols-2 xl:min-h-0 xl:grid-cols-1 xl:overflow-y-auto xl:pe-1">
          {carriers.map((carrier) => (
            <li key={carrier.id} className="flex flex-col rounded-card bg-surface p-5 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">{carrier.name}</h2>
                  <p className="mt-0.5 text-sm text-muted">{carrier.demoShipping ? "محاكاة محلية · إصدار بوليصة تجريبية" : adapterLabels[carrier.adapter]}</p>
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
              {carrier.due.count > 0 && (
                <div className="mt-4 rounded-tag bg-warn-soft px-3 py-2.5 text-sm">
                  <p className="text-warn">
                    صافي المستحق عن <span className="num">{num(carrier.due.count)}</span> شحنة
                  </p>
                  <p className="num mt-0.5 text-xl font-semibold text-ink">{egp(carrier.due.remaining)}</p>
                  <p className="text-muted">
                    تحصيل {egp(carrier.due.collected)} · شحن {egp(carrier.due.fees)}
                    {!!carrier.due.deducted && ` · مرتجعات ${egp(carrier.due.deducted)}`}
                    {!!carrier.due.remitted && ` · تم توريد ${egp(carrier.due.remitted)}`}
                  </p>
                </div>
              )}
              {isAdmin && (
                <div className="mt-4 flex gap-1 border-t border-line pt-3">
                  {carrier.due.count > 0 && (
                    <Button size="sm" variant="primary" onClick={() => setSettling(carrier)}>
                      سجّل توريد
                    </Button>
                  )}
                  <Button size="sm" variant="quiet" onClick={() => setEditing(carrier)}>
                    تعديل البيانات
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {carriers && carriers.length > 0 && <RatesTable carriers={carriers.filter((carrier) => carrier.active)} canEdit={isAdmin} />}
      </div>
      {settling && <SettleModal carrier={settling} onClose={() => setSettling(null)} onDone={() => (setSettling(null), mutate())} />}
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

interface Unsettled {
  id: string;
  trackingNumber: string | null;
  codAmount: string;
  remaining: number;
  fee: string;
  order: { seq: number; customerName: string };
}

/** The carrier handed over cash: tick the shipments it covers and record what was received. */
function SettleModal({ carrier, onClose, onDone }: { carrier: Carrier; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const { data: shipments } = useSWR<Unsettled[]>(`/carriers/${carrier.id}/unsettled`, fetcher);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const chosen = (shipments ?? []).filter((shipment) => !skipped.has(shipment.id));
  const expected = Math.round(chosen.reduce((total, shipment) => total + shipment.remaining, 0) * 100) / 100;
  const received = amount === '' ? expected : Number(amount);

  const payment = useOnlinePayment(received, 0, true);

  async function settle() {
    const done = await run(
      () => api(`/carriers/${carrier.id}/settle`, { body: { shipmentIds: chosen.map((shipment) => shipment.id), amount: received, expected, payment: payment.payment, note: note || undefined } }),
      'اتسجّل التوريد',
    );
    if (done) onDone();
  }

  return (
    <Modal
      title={`توريد من ${carrier.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={chosen.length === 0 || received <= 0 || received > expected || payment.missing} onClick={settle}>
            سجّل توريد {egp(received)}
          </Button>
        </>
      }
    >
      {!shipments ? (
        <Loading />
      ) : (
        <>
          <p className="mb-2 text-muted">علّم على الشحنات اللي الشركة ورّدت فلوسها.</p>
          <ul className="divide-y divide-line">
            {shipments.map((shipment) => (
              <li key={shipment.id}>
                <label className="flex cursor-pointer items-center gap-3 py-2.5">
                  <input
                    type="checkbox"
                    className="size-5 accent-denim"
                    checked={!skipped.has(shipment.id)}
                    onChange={(event) => {
                      const next = new Set(skipped);
                      if (event.target.checked) next.delete(shipment.id);
                      else next.add(shipment.id);
                      setSkipped(next);
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{shipment.order.customerName}</span>
                    <span dir="ltr" className="num block text-end text-sm text-muted">{shipment.trackingNumber ?? `W-${String(shipment.order.seq).padStart(5, '0')}`}</span>
                  </span>
                  <span className="num font-semibold">{egp(shipment.remaining)}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-4 space-y-3 border-t border-line pt-4">
            <Field label="المبلغ اللي استلمته" hint={`صافي المستحق بعد الشحن والمرتجعات والتوريدات السابقة ${egp(expected)}`}>
              <Input type="number" min={0} dir="ltr" placeholder={String(expected)} value={amount} onChange={(event) => setAmount(event.target.value)} />
            </Field>
            {received > 0 && received < expected && <p className="text-sm text-muted">يتوزع التوريد على أقدم الشحنات المختارة أولًا. المتبقي {egp(expected - received)}</p>}
            {received > expected && <p className="text-sm text-alert">المبلغ أكبر من المستحق</p>}
            {payment.fields}
            <Field label="ملاحظة (اختياري)">
              <Input value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
          </div>
        </>
      )}
    </Modal>
  );
}

interface RatesData {
  governorates: string[];
  rates: { governorate: string; carrierId: string | null; fee: number }[];
}

const rateKey = (governorate: string, carrierId: string | null) => `${governorate}|${carrierId ?? ''}`;

/** Delivery prices per governorate: what the customer pays, and what each carrier charges the shop. */
function RatesTable({ carriers, canEdit }: { carriers: Carrier[]; canEdit: boolean }) {
  const { busy, run } = useAction();
  const { data, mutate } = useSWR<RatesData>('/shipping-rates', fetcher);
  const [values, setValues] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (data) {
      setValues(Object.fromEntries(data.rates.map((rate) => [rateKey(rate.governorate, rate.carrierId), String(rate.fee)])));
      setDirty(false);
    }
  }, [data]);
  if (!data) return null;

  const columns: { id: string | null; label: string }[] = [{ id: null, label: 'سعر العميل' }, ...carriers.map((carrier) => ({ id: carrier.id, label: `تكلفة ${carrier.name}` }))];

  async function save() {
    const rates = data!.governorates.flatMap((governorate) =>
      columns.flatMap((column) => {
        const value = values[rateKey(governorate, column.id)];
        return value === undefined || value === '' ? [] : [{ governorate, carrierId: column.id, fee: Number(value) }];
      }),
    );
    if (await run(() => api('/shipping-rates', { method: 'PUT', body: { rates } }), 'اتحفظ جدول الأسعار')) mutate();
  }

  return (
    <Panel className="mt-6 xl:mt-0 xl:flex xl:min-h-0 xl:flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
        <div>
          <h2 className="font-semibold">أسعار الشحن بالمحافظة</h2>
          <p className="text-sm text-muted">سعر العميل بيتحط لوحده في طلب الشحن، وتكلفة الشركة بتتسجّل وقت التسليم. الخانة الفاضية بتاخد السعر الافتراضي.</p>
        </div>
        {canEdit && (
          <Button variant="primary" busy={busy} disabled={!dirty} onClick={save}>
            حفظ الأسعار
          </Button>
        )}
      </div>
      <div className="max-h-[30rem] overflow-auto xl:max-h-none xl:min-h-0 xl:flex-1">
        <table className="w-full text-start">
          <thead className="sticky top-0 bg-surface text-sm text-muted">
            <tr>
              <th scope="col" className="px-5 py-2 text-start font-medium">المحافظة</th>
              {columns.map((column) => (
                <th key={column.id ?? 'customer'} scope="col" className="px-2 py-2 text-start font-medium whitespace-nowrap">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.governorates.map((governorate) => (
              <tr key={governorate}>
                <th scope="row" className="px-5 py-1.5 text-start font-medium whitespace-nowrap">{governorate}</th>
                {columns.map((column) => (
                  <td key={column.id ?? 'customer'} className="px-2 py-1.5">
                    <input
                      type="number"
                      min={0}
                      dir="ltr"
                      disabled={!canEdit}
                      placeholder="–"
                      aria-label={`${column.label} — ${governorate}`}
                      value={values[rateKey(governorate, column.id)] ?? ''}
                      onChange={(event) => (setValues({ ...values, [rateKey(governorate, column.id)]: event.target.value }), setDirty(true))}
                      className="num h-9 w-24 rounded-tag border border-line bg-surface text-center focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20 disabled:bg-canvas"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
