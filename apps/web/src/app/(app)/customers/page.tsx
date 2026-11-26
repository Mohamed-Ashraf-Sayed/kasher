'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { MessageCircle, Search } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, orderNumber, saleNumber, statusLabels, whatsappLink } from '@/lib/format';
import type { OnlineOrder, Sale } from '@/lib/types';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, useAction } from '@/components/ui';

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  notes: string | null;
  purchases: number;
  spent: number;
  lastPurchaseAt: string | null;
}

interface CustomerDetail extends CustomerRow {
  sales: Sale[];
  orders: OnlineOrder[];
}

export default function CustomersPage() {
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: customers, mutate } = useSWR<CustomerRow[]>(`/customers?q=${encodeURIComponent(query.trim())}`, fetcher, { keepPreviousData: true });

  return (
    <div className="mx-auto max-w-5xl px-4 pb-6 pt-2 lg:px-0">
      <PageHeader title="العملاء" description="كل عميل اشترى من المحل برقم موبايله أو طلب من الموقع، ومشترياته." />
      <div className="relative mb-4 max-w-md">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input aria-label="ابحث في العملاء" placeholder="الاسم أو الموبايل" value={query} onChange={(event) => setQuery(event.target.value)} className="ps-9" />
      </div>
      <Panel>
        {!customers ? (
          <Loading />
        ) : customers.length === 0 ? (
          <Empty title={query ? 'مفيش عميل بالبيانات دي' : 'لسه مفيش عملاء'} hint={query ? undefined : 'اكتب موبايل العميل في الكاشير وقت البيع وهيتسجّل هنا لوحده.'} />
        ) : (
          <ul className="divide-y divide-line">
            {customers.map((customer) => (
              <li key={customer.id}>
                <button type="button" onClick={() => setOpenId(customer.id)} className="flex w-full items-center gap-4 px-5 py-3 text-start hover:bg-subtle">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{customer.name}</p>
                    <p dir="ltr" className="num text-end text-sm text-muted">{customer.phone}</p>
                  </div>
                  <span className="hidden w-28 text-sm text-muted sm:block">{customer.lastPurchaseAt ? `آخر شراء ${formatDate(customer.lastPurchaseAt)}` : ''}</span>
                  <span className="w-20 text-sm text-muted">
                    <span className="num">{num(customer.purchases)}</span> مرة
                  </span>
                  <span className="num w-24 text-end font-semibold">{egp(customer.spent)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {openId && <CustomerModal id={openId} onClose={() => setOpenId(null)} onSaved={() => mutate()} />}
    </div>
  );
}

function CustomerModal({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const { data: customer, mutate } = useSWR<CustomerDetail>(`/customers/${id}`, fetcher);
  const [form, setForm] = useState({ name: '', notes: '' });
  useEffect(() => {
    if (customer) setForm({ name: customer.name, notes: customer.notes ?? '' });
  }, [customer]);

  if (!customer) {
    return (
      <Modal title="العميل" onClose={onClose}>
        <Loading />
      </Modal>
    );
  }

  const history = [
    ...customer.sales.map((sale) => ({ key: sale.id, date: sale.createdAt, label: saleNumber(sale.seq), where: 'المحل', total: sale.total, items: sale.items, status: null as string | null })),
    ...customer.orders.map((order) => ({ key: order.id, date: order.createdAt, label: orderNumber(order.seq), where: 'أونلاين', total: order.total, items: order.items, status: statusLabels[order.status] })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  async function save() {
    if (await run(() => api(`/customers/${id}`, { method: 'PATCH', body: form }), 'اتحفظت بيانات العميل')) {
      mutate();
      onSaved();
    }
  }

  return (
    <Modal
      title={customer.name}
      onClose={onClose}
      footer={
        <>
          <a href={whatsappLink(customer.phone, '')} target="_blank" rel="noreferrer" className="me-auto inline-flex h-10 items-center gap-2 rounded-tag px-3 font-medium text-ok hover:bg-ok-soft">
            <MessageCircle className="size-4" aria-hidden />
            واتساب
          </a>
          <Button onClick={onClose}>إغلاق</Button>
          <Button variant="primary" busy={busy} disabled={form.name.trim().length < 2} onClick={save}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="الاسم">
          <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <Field label="الموبايل">
          <Input dir="ltr" value={customer.phone} readOnly className="bg-canvas text-muted" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="ملاحظات" hint="مقاسه، اللي بيحبه، أي حاجة تفيد الكاشير.">
            <Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
          </Field>
        </div>
      </div>

      <h3 className="mt-6 mb-1 font-semibold">المشتريات</h3>
      {history.length === 0 ? (
        <p className="text-muted">مفيش مشتريات مسجّلة.</p>
      ) : (
        <ul className="divide-y divide-line">
          {history.map((entry) => (
            <li key={entry.key} className="py-2.5">
              <div className="flex items-center gap-2">
                <span dir="ltr" className="num font-medium">{entry.label}</span>
                <Badge tone={entry.where === 'المحل' ? 'neutral' : 'denim'}>{entry.where}</Badge>
                {entry.status && <span className="text-sm text-muted">{entry.status}</span>}
                <span className="num ms-auto text-sm text-muted">{formatDate(entry.date)}</span>
                <span className="num w-24 text-end font-semibold">{egp(entry.total)}</span>
              </div>
              <p className="mt-0.5 truncate text-sm text-muted">{entry.items.map((item) => `${item.name} (${item.color} / ${item.size})`).join('، ')}</p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
