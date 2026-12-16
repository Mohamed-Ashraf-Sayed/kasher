'use client';

import { openDrawerForCashIn } from '@/lib/printer';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { FileText, HandCoins, MessageCircle, Plus, Repeat, Users, Wallet } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, orderNumber, saleNumber, statusLabels, whatsappLink } from '@/lib/format';
import type { MoneyMethod, OnlineOrder, Sale } from '@/lib/types';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, SearchField, StatCard, StatGrid, TableCard, Tabs, cx, table, useAction } from '@/components/ui';
import { StatementModal } from '@/components/statement';
import { MethodSelect } from '@/components/pieces';
import { useCan } from '@/components/shell';

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  notes: string | null;
  /** What they owe; negative when the shop holds credit for them. */
  balance: number;
  creditLimit: number | null;
  openingBalance: number;
  points: number;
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
  const [adding, setAdding] = useState(false);
  const [only, setOnly] = useState<'all' | 'owing' | 'credit'>('all');
  const { data: customers, mutate } = useSWR<CustomerRow[]>(`/customers?q=${encodeURIComponent(query.trim())}`, fetcher, { keepPreviousData: true });

  const everyone = customers ?? [];
  const owing = everyone.filter((customer) => customer.balance > 0);
  const holding = everyone.filter((customer) => customer.balance < 0);
  const list = only === 'owing' ? owing : only === 'credit' ? holding : everyone;
  const returning = list.filter((customer) => customer.purchases > 1).length;

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader
        title="العملاء"
        description="كل عميل اشترى من المحل برقم موبايله أو طلب من الموقع، ومشترياته وحسابه."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            عميل جديد
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={Users} accent label="كل العملاء" value={num(list.length)} footer="مسجّلين برقم الموبايل" />
        <StatCard icon={Repeat} label="رجعوا اشتروا تاني" value={num(returning)} footer={list.length ? `${Math.round((returning / list.length) * 100)}% من العملاء` : '—'} />
        <StatCard icon={HandCoins} tone={owing.length ? 'warn' : undefined} label="آجل على العملاء" value={egp(owing.reduce((total, customer) => total + customer.balance, 0))} footer={`${num(owing.length)} عميل عليه فلوس`} />
        <StatCard icon={Wallet} label="رصيد للعملاء عندك" value={egp(holding.reduce((total, customer) => total - customer.balance, 0))} footer="عربون ورصيد مرتجعات" />
      </StatGrid>
      <TableCard
        title="قائمة العملاء"
        tools={
          <>
            <Tabs
              label="تصفية العملاء"
              value={only}
              onChange={setOnly}
              items={[
                { value: 'all', label: 'الكل', count: everyone.length },
                { value: 'owing', label: 'عليهم آجل', count: owing.length },
                { value: 'credit', label: 'ليهم رصيد', count: holding.length },
              ]}
            />
            <SearchField value={query} onChange={setQuery} placeholder="الاسم أو الموبايل" label="ابحث في العملاء" className="w-full sm:w-72" />
          </>
        }
      >
        {!customers ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty title={query ? 'مفيش عميل بالبيانات دي' : 'لسه مفيش عملاء'} hint={query ? undefined : 'اكتب موبايل العميل في الكاشير وقت البيع وهيتسجّل هنا لوحده.'} />
        ) : (
          <div className="max-h-[calc(100dvh-31.5rem)] min-h-44 overflow-auto">
            <table className={cx(table.table, 'min-w-[760px]')}>
              <thead className="sticky top-0 z-10">
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>العميل</th>
                  <th scope="col" className={table.th}>الموبايل</th>
                  <th scope="col" className={table.th}>مرات الشراء</th>
                  <th scope="col" className={table.th}>آخر شراء</th>
                  <th scope="col" className={table.th}>الحساب</th>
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
                    <td className={table.td}>
                      {customer.balance > 0 ? <Badge tone="warn">عليه {egp(customer.balance)}</Badge> : customer.balance < 0 ? <Badge tone="ok">له {egp(-customer.balance)}</Badge> : <span className="text-muted">—</span>}
                      {customer.points > 0 && <span className="num ms-2 text-[13px] text-muted">{num(customer.points)} نقطة</span>}
                    </td>
                    <td className={cx(table.td, 'num text-end font-medium whitespace-nowrap text-ink')}>{egp(customer.spent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TableCard>
      {openId && <CustomerModal id={openId} onClose={() => setOpenId(null)} onSaved={() => mutate()} />}
      {adding && <NewCustomerModal onClose={() => setAdding(false)} onDone={(id) => (setAdding(false), mutate(), setOpenId(id))} />}
    </div>
  );
}

function CustomerModal({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const { data: customer, mutate } = useSWR<CustomerDetail>(`/customers/${id}`, fetcher);
  const manager = useCan('unlimited');
  const [linkCode,setLinkCode] = useState('');
  const [form, setForm] = useState({ name: '', notes: '', creditLimit: '', openingBalance: '' });
  const [statement, setStatement] = useState(false);
  const [collecting, setCollecting] = useState(false);
  useEffect(() => {
    if (customer) setForm({ name: customer.name, notes: customer.notes ?? '', creditLimit: customer.creditLimit === null ? '' : String(customer.creditLimit), openingBalance: customer.openingBalance ? String(customer.openingBalance) : '' });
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
    const body = {
      name: form.name,
      notes: form.notes,
      // Only a manager sets how much a customer may owe.
      ...(manager ? { creditLimit: form.creditLimit === '' ? null : Number(form.creditLimit), openingBalance: Number(form.openingBalance) || 0 } : {}),
    };
    if (await run(() => api(`/customers/${id}`, { method: 'PATCH', body }), 'اتحفظت بيانات العميل')) {
      mutate();
      onSaved();
    }
  }

  if (statement) {
    return (
      <StatementModal
        name={customer.name}
        path={`/customers/${id}/statement`}
        exportPath={`/export/customer-statement.xlsx?id=${id}`}
        debitLabel="آجل"
        creditLabel="سداد ومرتجع"
        owedLabel="الباقي عليه"
        onClose={() => setStatement(false)}
      />
    );
  }
  if (collecting) return <CollectModal customer={customer} onClose={() => setCollecting(false)} onDone={() => (setCollecting(false), mutate(), onSaved())} />;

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
      {manager && <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-tag border border-line p-3">
        <div><p className="font-semibold">ربط نقاط العميل بالموقع</p>
          <p className="text-sm text-muted">اتأكد من هوية العميل قبل تسليمه الكود. صالح مرة واحدة لمدة ١٠ دقايق.</p>
          {linkCode && <strong className="num select-all text-xl tracking-widest" dir="ltr">{linkCode}</strong>}
        </div>
        <Button busy={busy} onClick={async()=>{
          const issued=await run(()=>api<{code:string}>(`/customers/${id}/store-code`,{body:{}}),'تم إصدار كود الربط');
          if(issued)setLinkCode(issued.code);
        }}>{linkCode?'استبدال الكود':'إصدار كود الربط'}</Button>
      </div>}
      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[10px] bg-subtle px-4 py-3">
        <div>
          <p className="text-[13px] text-muted">{customer.balance < 0 ? 'له رصيد عندك' : 'الباقي عليه'}</p>
          <p className={cx('num text-[22px] font-semibold', customer.balance > 0 ? 'text-selvedge' : customer.balance < 0 ? 'text-ok' : 'text-ink')}>{egp(Math.abs(customer.balance))}</p>
        </div>
        <div>
          <p className="text-[13px] text-muted">نقاط الولاء</p>
          <p className="num text-[22px] font-semibold text-ink">{num(customer.points)}</p>
        </div>
        <div className="ms-auto flex gap-2">
          <Button onClick={() => setStatement(true)}>
            <FileText className="size-4" aria-hidden />
            كشف حساب
          </Button>
          <Button variant="primary" disabled={customer.balance === 0} onClick={() => setCollecting(true)}>
            <HandCoins className="size-4" aria-hidden />
            {customer.balance < 0 ? 'ردّ الرصيد' : 'تحصيل'}
          </Button>
        </div>
      </div>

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
        {manager && (
          <>
            <Field label="حد البيع الآجل" hint="أقصى مبلغ الكاشير يبيع بيه على الحساب. فاضي = الآجل للمدير بس.">
              <Input type="number" min={0} dir="ltr" value={form.creditLimit} onChange={(event) => setForm({ ...form, creditLimit: event.target.value })} />
            </Field>
            <Field label="الرصيد الافتتاحي" hint="اللي كان عليه قبل ما تبدأ تسجّل على السيستم.">
              <Input type="number" dir="ltr" value={form.openingBalance} onChange={(event) => setForm({ ...form, openingBalance: event.target.value })} />
            </Field>
          </>
        )}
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

function NewCustomerModal({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ name: '', phone: '' });
  async function save() {
    const created = await run(() => api<{ id: string }>('/customers', { body: form }), 'اتسجّل العميل');
    if (created) onDone(created.id);
  }
  return (
    <Modal
      title="عميل جديد"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={form.name.trim().length < 2 || form.phone.trim().length < 6} onClick={save}>
            سجّل العميل
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="الاسم">
          <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <Field label="الموبايل">
          <Input dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

/** Take money a customer owes, or hand back credit the shop holds for them. Cash goes through the open till. */
function CollectModal({ customer, onClose, onDone }: { customer: CustomerRow; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const out = customer.balance < 0;
  const most = Math.abs(customer.balance);
  const [amount, setAmount] = useState(String(most));
  const [method, setMethod] = useState<MoneyMethod>('CASH');
  const [note, setNote] = useState('');
  const value = Number(amount);
  return (
    <Modal
      title={out ? `ردّ رصيد ${customer.name}` : `تحصيل من ${customer.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!(value > 0) || (out && value > most)}
            onClick={async () => (await run(() => api(`/customers/${customer.id}/payments`, { body: { amount: value, method, direction: out ? 'OUT' : 'IN', note: note || undefined } }), out ? 'اتردّ الرصيد' : 'اتسجّل التحصيل')) && (!out && method === 'CASH' && openDrawerForCashIn(), onDone())}
          >
            {out ? 'ردّ المبلغ' : 'سجّل التحصيل'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-tag bg-canvas px-3 py-2">
          {out ? 'له رصيد عندك' : 'الباقي عليه'}: <span className="num font-semibold">{egp(most)}</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="المبلغ">
            <Input autoFocus type="number" min={0} dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <Field label="طريقة الدفع">
            <MethodSelect value={method} onChange={setMethod} />
          </Field>
        </div>
        <Field label="ملاحظة (اختياري)">
          <Input value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {method === 'CASH' && <p className="text-[13.5px] text-muted">الكاش بيتسجّل على الوردية المفتوحة ويدخل في حساب الدرج.</p>}
        {!out && value > most && <ErrorNote message="المبلغ أكبر من اللي عليه — الزيادة هتفضل رصيد للعميل." />}
      </div>
    </Modal>
  );
}
