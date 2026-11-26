'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { MessageCircle, Repeat, UserPlus, Users, Wallet } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, orderNumber, saleNumber, statusLabels, whatsappLink } from '@/lib/format';
import type { OnlineOrder, Sale } from '@/lib/types';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, SearchField, StatCard, StatGrid, TableCard, cx, table, useAction } from '@/components/ui';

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

  const list = customers ?? [];
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const returning = list.filter((customer) => customer.purchases > 1).length;
  const spent = list.reduce((total, customer) => total + customer.spent, 0);

  return (
    <div className="mx-auto max-w-[96rem] px-4 pb-6 lg:px-0">
      <PageHeader title="العملاء" description="كل عميل اشترى من المحل برقم موبايله أو طلب من الموقع، ومشترياته." />
      <StatGrid>
        <StatCard icon={Users} accent label="كل العملاء" value={num(list.length)} footer="مسجّلين برقم الموبايل" />
        <StatCard icon={Repeat} label="رجعوا اشتروا تاني" value={num(returning)} footer={list.length ? `${Math.round((returning / list.length) * 100)}% من العملاء` : '—'} />
        <StatCard icon={UserPlus} label="اشتروا الشهر ده" value={num(list.filter((customer) => customer.lastPurchaseAt && new Date(customer.lastPurchaseAt).getTime() >= monthStart).length)} footer="آخر شراء خلال الشهر" />
        <StatCard icon={Wallet} label="متوسط إنفاق العميل" value={egp(list.length ? Math.round(spent / list.length) : 0)} footer="المحل والموقع" />
      </StatGrid>
      <TableCard title="قائمة العملاء" tools={<SearchField value={query} onChange={setQuery} placeholder="الاسم أو الموبايل" label="ابحث في العملاء" className="w-full sm:w-72" />}>
        {!customers ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty title={query ? 'مفيش عميل بالبيانات دي' : 'لسه مفيش عملاء'} hint={query ? undefined : 'اكتب موبايل العميل في الكاشير وقت البيع وهيتسجّل هنا لوحده.'} />
        ) : (
          <div className={table.wrap}>
            <table className={cx(table.table, 'min-w-[680px]')}>
              <thead>
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>العميل</th>
                  <th scope="col" className={table.th}>الموبايل</th>
                  <th scope="col" className={table.th}>مرات الشراء</th>
                  <th scope="col" className={table.th}>آخر شراء</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>إجمالي مشترياته</th>
                </tr>
              </thead>
              <tbody>
                {list.map((customer) => (
                  <tr key={customer.id} className={table.row} onClick={() => setOpenId(customer.id)}>
                    <td className={table.td}>
                      <button type="button" onClick={() => setOpenId(customer.id)} className="flex items-center gap-3 text-start">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-denim-soft text-[14px] font-semibold text-denim" aria-hidden>
                          {customer.name.trim().slice(0, 1)}
                        </span>
                        <span className="font-medium text-ink">{customer.name}</span>
                        {customer.purchases > 1 && <Badge tone="denim">عميل متكرر</Badge>}
                      </button>
                    </td>
                    <td className={table.td}>
                      <span dir="ltr" className="num text-body">{customer.phone}</span>
                    </td>
                    <td className={cx(table.td, 'text-body')}>
                      <span className="num">{num(customer.purchases)}</span> مرة
                    </td>
                    <td className={cx(table.td, 'num text-body')}>{customer.lastPurchaseAt ? formatDate(customer.lastPurchaseAt) : '—'}</td>
                    <td className={cx(table.td, 'num text-end font-medium whitespace-nowrap text-ink')}>{egp(customer.spent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TableCard>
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
