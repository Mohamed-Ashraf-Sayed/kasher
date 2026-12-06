'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { AlarmClock, Factory, FileText, HandCoins, Pencil, Plus, TicketPercent, Wallet } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, todayIso } from '@/lib/format';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Panel, SearchField, Select, StatCard, StatGrid, cx, useAction } from '@/components/ui';
import { SourceSelect, sourceOf } from '@/components/accounts';
import { StatementModal } from '@/components/statement';
import { ShareBar } from '@/components/books';
import { useCan, useUser } from '@/components/shell';

interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  contact: string | null;
  address: string | null;
  taxNumber: string | null;
  category: string | null;
  termDays: number;
  creditLimit: number | null;
  active: boolean;
  openingBalance: number;
  invoices: number;
  bought: number;
  balance: number;
  overdue: number;
  lastPurchaseAt: string | null;
  lastPaymentAt: string | null;
}

interface Account {
  balance: number;
  overdue: number;
  bought: number;
  aging: { notDue: number; d30: number; d60: number; older: number };
  invoices: { id: string | null; seq: number | null; invoiceNo: string | null; date: string; dueDate: string; total: number; returned: number; paid: number; remaining: number; overdueDays: number }[];
  payments: { id: string; seq: number; amount: number; method: string; reference: string | null; note: string | null; paidAt: string }[];
  topModels: { name: string; modelCode: string; pieces: number; value: number }[];
  months: { month: string; bought: number; paid: number }[];
}

const methods: Record<string, string> = { CASH: 'نقدي', TRANSFER: 'تحويل بنكي', CHEQUE: 'شيك', DISCOUNT: 'خصم مكتسب' };
const monthName = (month: string) => new Intl.DateTimeFormat('ar-EG', { month: 'short' }).format(new Date(`${month}-01T12:00:00`));

export default function SuppliersPage() {
  const user = useUser();
  const allowed = useCan('purchasing');
  const { data: suppliers, mutate } = useSWR<Supplier[]>(allowed ? '/suppliers' : null, fetcher);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'new' | 'edit' | 'pay' | 'discount' | 'statement' | null>(null);
  const shown = (suppliers ?? []).filter((supplier) => !query || [supplier.name, supplier.category, supplier.contact, supplier.phone].some((value) => value?.includes(query)));
  const supplier = suppliers?.find((entry) => entry.id === selected) ?? shown[0];
  const { data: account, mutate: reloadAccount } = useSWR<Account>(supplier ? `/suppliers/${supplier.id}/account` : null, fetcher, { keepPreviousData: true });
  const done = () => (setDialog(null), mutate(), reloadAccount());

  if (user.id && !allowed) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="حسابات الموردين لأمين المخزن أو المدير." />
      </div>
    );
  }

  const owed = (suppliers ?? []).reduce((sum, entry) => sum + Math.max(0, entry.balance), 0);
  const overdue = (suppliers ?? []).reduce((sum, entry) => sum + entry.overdue, 0);
  const top = Math.max(1, ...(account?.months ?? []).flatMap((month) => [month.bought, month.paid]));

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="حسابات الموردين"
        description="رصيد كل مورد وما حلّ موعد سداده، وفواتيره المفتوحة وسندات السداد والخصومات."
        actions={
          <Button variant="primary" onClick={() => setDialog('new')}>
            <Plus className="size-4" aria-hidden />
            مورد جديد
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={Factory} accent label="الموردون" value={num((suppliers ?? []).filter((entry) => entry.active).length)} />
        <StatCard icon={Wallet} label="مستحق للموردين" value={egp(owed)} footer={`على ${num((suppliers ?? []).filter((entry) => entry.balance > 0).length)} مورد`} />
        <StatCard icon={AlarmClock} tone={overdue > 0 ? 'alert' : undefined} label="حلّ موعد سداده" value={egp(overdue)} footer={owed > 0 ? `${Math.round((overdue / owed) * 100)}% من المستحق` : undefined} />
        <StatCard icon={HandCoins} label="أرصدة لصالح المحل" value={egp((suppliers ?? []).reduce((sum, entry) => sum + Math.max(0, -entry.balance), 0))} footer="مدفوع مقدمًا" />
      </StatGrid>
      {!suppliers ? (
        <Loading />
      ) : suppliers.length === 0 ? (
        <Panel>
          <Empty title="لم يُسجَّل موردون" hint="أضف المورد وشروط السداد المتفق عليها معه." />
        </Panel>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[21rem_minmax(0,1fr)] lg:h-[calc(100dvh-23.6rem)] lg:min-h-80">
          <Panel className="flex min-h-0 flex-col">
            <div className="p-3">
              <SearchField value={query} onChange={setQuery} placeholder="اسم المورد أو نشاطه" label="بحث في الموردين" />
            </div>
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line">
              {shown.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={entry.id === supplier?.id}
                    onClick={() => setSelected(entry.id)}
                    className={cx('flex w-full items-center gap-3 px-4 py-3 text-start', entry.id === supplier?.id ? 'bg-denim-soft' : 'hover:bg-hover', !entry.active && 'opacity-55')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{entry.name}</span>
                      <span className="block truncate text-[13px] text-muted">{entry.category ?? 'بدون نشاط'}</span>
                    </span>
                    <span className="text-end">
                      <span className={cx('num block text-[14.5px] font-semibold', entry.balance > 0 ? 'text-ink' : 'text-muted')}>{num(entry.balance)}</span>
                      {entry.overdue > 0 && <Badge tone="alert">متأخر {num(entry.overdue)}</Badge>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Panel>

          {supplier && (
            <Panel className="flex min-h-0 flex-col">
              <div className="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-line px-6 py-4">
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-2 text-[18px] font-bold">
                    {supplier.name}
                    {!supplier.active && <Badge>موقوف</Badge>}
                  </h2>
                  <p className="mt-0.5 text-[13.5px] text-muted">
                    {[supplier.contact, supplier.phone, supplier.address].filter(Boolean).join(' · ') || 'لا توجد بيانات اتصال'}
                  </p>
                  <p className="mt-1 flex flex-wrap gap-2 text-[13px]">
                    <Badge tone="denim">{supplier.termDays > 0 ? `السداد خلال ${num(supplier.termDays)} يوم` : 'السداد عند الاستلام'}</Badge>
                    {supplier.creditLimit !== null && (
                      <Badge tone={supplier.balance > supplier.creditLimit ? 'alert' : 'neutral'}>
                        حد الائتمان {num(supplier.creditLimit)}
                        {supplier.balance > supplier.creditLimit && ' — تم تجاوزه'}
                      </Badge>
                    )}
                    {supplier.taxNumber && <Badge>رقم ضريبي {supplier.taxNumber}</Badge>}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-[13px] text-muted">{supplier.balance < 0 ? 'رصيد لصالح المحل' : 'الرصيد المستحق'}</p>
                  <p className={cx('num text-[26px] leading-8 font-bold', supplier.overdue > 0 && 'text-selvedge')}>{egp(Math.abs(supplier.balance))}</p>
                </div>
                <div className="flex w-full flex-wrap gap-2">
                  <Button variant="primary" size="sm" disabled={supplier.balance <= 0} onClick={() => setDialog('pay')}>
                    <HandCoins className="size-4" aria-hidden />
                    سند سداد
                  </Button>
                  <Button size="sm" disabled={supplier.balance <= 0} onClick={() => setDialog('discount')}>
                    <TicketPercent className="size-4" aria-hidden />
                    خصم مكتسب
                  </Button>
                  <Button size="sm" onClick={() => setDialog('statement')}>
                    <FileText className="size-4" aria-hidden />
                    كشف حساب
                  </Button>
                  <Button size="sm" onClick={() => setDialog('edit')}>
                    <Pencil className="size-4" aria-hidden />
                    تعديل البيانات
                  </Button>
                </div>
              </div>
              {!account ? (
                <Loading />
              ) : (
                <div className="grid min-h-0 flex-1 gap-x-6 overflow-y-auto px-6 py-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
                  <div className="min-w-0">
                    <h3 className="mb-2 text-[14.5px] font-bold">الفواتير</h3>
                    {account.invoices.length === 0 ? (
                      <p className="text-[14px] text-muted">لا توجد فواتير شراء من هذا المورد.</p>
                    ) : (
                      <ul className="divide-y divide-line rounded-tag ring-1 ring-line">
                        {account.invoices.map((invoice, index) => (
                          <li key={invoice.id ?? `opening-${index}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[14px]">
                            <span className="min-w-36 flex-1">
                              <span className="font-semibold">{invoice.seq ? `فاتورة P-${String(invoice.seq).padStart(4, '0')}` : 'رصيد افتتاحي'}</span>
                              <span className="block text-[13px] text-muted">
                                {formatDate(invoice.date)}
                                {invoice.seq && <> · تستحق {formatDate(invoice.dueDate)}</>}
                              </span>
                            </span>
                            <span className="num w-20 text-end text-muted">{num(invoice.total - invoice.returned)}</span>
                            <span className="num w-20 text-end font-semibold">{invoice.remaining > 0 ? num(invoice.remaining) : ''}</span>
                            <span className="w-28 text-end">
                              {invoice.remaining <= 0 ? <Badge tone="ok">مسددة</Badge> : invoice.overdueDays > 0 ? <Badge tone="alert">متأخرة {num(invoice.overdueDays)} يوم</Badge> : <Badge tone="warn">لم تستحق</Badge>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <h3 className="mt-5 mb-2 text-[14.5px] font-bold">سندات السداد والخصومات</h3>
                    {account.payments.length === 0 ? (
                      <p className="text-[14px] text-muted">لم يُسجَّل سداد بعد.</p>
                    ) : (
                      <ul className="divide-y divide-line rounded-tag ring-1 ring-line">
                        {account.payments.map((payment) => (
                          <li key={payment.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[14px]">
                            <span className="min-w-36 flex-1">
                              <span className="font-semibold">سند رقم <span className="num">{num(payment.seq)}</span></span>
                              <span className="block text-[13px] text-muted">
                                {formatDate(payment.paidAt)}
                                {payment.reference && <> · <span dir="ltr">{payment.reference}</span></>}
                                {payment.note && <> · {payment.note}</>}
                              </span>
                            </span>
                            <Badge tone={payment.method === 'DISCOUNT' ? 'denim' : 'neutral'}>{methods[payment.method] ?? payment.method}</Badge>
                            <span className="num w-24 text-end font-semibold">{num(payment.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-5 max-xl:mt-5">
                    <div>
                      <h3 className="mb-2 text-[14.5px] font-bold">أعمار المستحق</h3>
                      {account.balance > 0 ? (
                        <ShareBar
                          parts={[
                            { label: 'لم يستحق بعد', value: account.aging.notDue },
                            { label: 'متأخر حتى 30 يوم', value: account.aging.d30 },
                            { label: 'متأخر 31–60 يوم', value: account.aging.d60 },
                            { label: 'متأخر أكثر من 60', value: account.aging.older },
                          ]}
                        />
                      ) : (
                        <p className="text-[14px] text-muted">لا يوجد مستحق.</p>
                      )}
                    </div>
                    <div>
                      <h3 className="mb-2 text-[14.5px] font-bold">المشتريات والسداد</h3>
                      <div className="flex h-28 items-end gap-2" role="img" aria-label="المشتريات والسداد في آخر ستة شهور">
                        {account.months.map((month) => (
                          <div key={month.month} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                            <div className="flex min-h-0 flex-1 items-end justify-center gap-1">
                              <span className="w-2/5 rounded-t-[4px] bg-series-2" style={{ height: `${Math.max(2, (month.bought / top) * 100)}%` }} title={`مشتريات ${num(month.bought)}`} />
                              <span className="w-2/5 rounded-t-[4px] bg-series-3" style={{ height: `${Math.max(2, (month.paid / top) * 100)}%` }} title={`سداد ${num(month.paid)}`} />
                            </div>
                            <span className="mt-1 text-center text-[12px] text-muted">{monthName(month.month)}</span>
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 flex gap-4 text-[13px] text-muted">
                        <span className="flex items-center gap-1.5">
                          <span className="size-2.5 rounded-[3px] bg-series-2" /> مشتريات
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="size-2.5 rounded-[3px] bg-series-3" /> سداد
                        </span>
                      </p>
                    </div>
                    {account.topModels.length > 0 && (
                      <div>
                        <h3 className="mb-2 text-[14.5px] font-bold">أكثر ما نشتريه منه</h3>
                        <ul className="space-y-1.5 text-[14px]">
                          {account.topModels.map((model) => (
                            <li key={model.modelCode} className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 truncate">{model.name}</span>
                              <span className="num text-[13px] text-muted">{num(model.pieces)} قطعة</span>
                              <span className="num w-16 text-end font-medium">{num(model.value)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </Panel>
          )}
        </div>
      )}
      {(dialog === 'new' || (dialog === 'edit' && supplier)) && <SupplierForm supplier={dialog === 'edit' ? supplier : undefined} onClose={() => setDialog(null)} onDone={done} />}
      {(dialog === 'pay' || dialog === 'discount') && supplier && <VoucherForm supplier={supplier} discount={dialog === 'discount'} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'statement' && supplier && (
        <StatementModal
          name={supplier.name}
          path={`/suppliers/${supplier.id}/statement`}
          exportPath={`/export/supplier-statement.xlsx?id=${supplier.id}`}
          debitLabel="مشتريات"
          creditLabel="سداد ومرتجع"
          owedLabel="الباقي عليك"
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function SupplierForm({ supplier, onClose, onDone }: { supplier?: Supplier; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({
    name: supplier?.name ?? '',
    category: supplier?.category ?? '',
    contact: supplier?.contact ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    taxNumber: supplier?.taxNumber ?? '',
    termDays: String(supplier?.termDays ?? 0),
    creditLimit: supplier?.creditLimit === null || supplier?.creditLimit === undefined ? '' : String(supplier.creditLimit),
    openingBalance: supplier?.openingBalance ? String(supplier.openingBalance) : '',
    notes: supplier?.notes ?? '',
    active: supplier?.active ?? true,
  });
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const { busy, run } = useAction();
  const save = async () => {
    const body = { ...form, termDays: Number(form.termDays) || 0, creditLimit: form.creditLimit === '' ? null : Number(form.creditLimit), openingBalance: Number(form.openingBalance) || 0 };
    if (await run(() => api(supplier ? `/suppliers/${supplier.id}` : '/suppliers', { method: supplier ? 'PATCH' : 'POST', body }), 'اتحفظت بيانات المورد')) onDone();
  };
  const text = (label: string, key: 'name' | 'category' | 'contact' | 'phone' | 'address' | 'taxNumber' | 'notes', ltr = false) => (
    <Field label={label}>
      <Input dir={ltr ? 'ltr' : undefined} value={form[key]} onChange={(event) => set({ [key]: event.target.value })} />
    </Field>
  );
  return (
    <Modal
      wide
      title={supplier ? 'بيانات المورد' : 'مورد جديد'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={form.name.trim().length < 2} onClick={save}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        {text('اسم المورد', 'name')}
        {text('النشاط', 'category')}
        {text('المسؤول', 'contact')}
        {text('الموبايل', 'phone', true)}
        {text('العنوان', 'address')}
        {text('الرقم الضريبي', 'taxNumber', true)}
        <Field label="مهلة السداد بالأيام" hint="صفر: السداد عند الاستلام.">
          <Input type="number" min={0} max={365} dir="ltr" value={form.termDays} onChange={(event) => set({ termDays: event.target.value })} />
        </Field>
        <Field label="حد الائتمان" hint="اتركه فارغًا إن لم يوجد حد.">
          <Input type="number" min={0} dir="ltr" value={form.creditLimit} onChange={(event) => set({ creditLimit: event.target.value })} />
        </Field>
        <Field label="رصيد افتتاحي مستحق له">
          <Input type="number" dir="ltr" value={form.openingBalance} onChange={(event) => set({ openingBalance: event.target.value })} />
        </Field>
        <div className="sm:col-span-3">{text('ملاحظات', 'notes')}</div>
      </div>
      {supplier && (
        <label className="mt-4 flex items-center gap-2 text-[14.5px]">
          <input type="checkbox" checked={form.active} onChange={(event) => set({ active: event.target.checked })} className="size-4" />
          مورد نتعامل معه حاليًا
        </label>
      )}
    </Modal>
  );
}

function VoucherForm({ supplier, discount, onClose, onDone }: { supplier: Supplier; discount: boolean; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(discount ? '' : String(supplier.overdue > 0 ? supplier.overdue : supplier.balance));
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [source, setSource] = useState('');
  const [paidAt, setPaidAt] = useState(todayIso);
  const [note, setNote] = useState('');
  const { busy, run } = useAction();
  const amount = Number(value);
  const save = async () => {
    const body = { amount, note: note || undefined, paidAt, method: discount ? 'DISCOUNT' : method, reference: reference || undefined, ...(discount ? {} : sourceOf(source)) };
    if (await run(() => api(`/suppliers/${supplier.id}/payments`, { body }), discount ? 'اتسجّل الخصم' : 'اتسجّل سند السداد')) onDone();
  };
  return (
    <Modal
      title={`${discount ? 'خصم مكتسب من' : 'سند سداد إلى'} ${supplier.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!(amount > 0) || amount > supplier.balance} onClick={save}>
            تسجيل
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[14.5px] text-muted">
          المستحق <span className="num font-semibold text-ink">{egp(supplier.balance)}</span>
          {supplier.overdue > 0 && (
            <>
              ، منه <span className="num font-semibold text-selvedge">{egp(supplier.overdue)}</span> حلّ موعده
            </>
          )}
          . {discount ? 'الخصم يُنزَّل من رصيد المورد ويُقيَّد إيرادًا دون خروج نقدية.' : 'السداد يُنزَّل من أقدم الفواتير أولًا.'}
        </p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="المبلغ">
            <Input type="number" min={0} dir="ltr" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} autoFocus />
          </Field>
          <Field label="التاريخ">
            <Input type="date" dir="ltr" max={todayIso()} value={paidAt} onChange={(event) => setPaidAt(event.target.value)} />
          </Field>
        </div>
        {!discount && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Field label="طريقة السداد">
                <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                  {(['CASH', 'TRANSFER', 'CHEQUE'] as const).map((entry) => (
                    <option key={entry} value={entry}>
                      {methods[entry]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={method === 'CHEQUE' ? 'رقم الشيك' : 'رقم المرجع'}>
                <Input dir="ltr" value={reference} onChange={(event) => setReference(event.target.value)} />
              </Field>
            </div>
            <Field label="من">
              <SourceSelect value={source} onChange={setSource} />
            </Field>
          </>
        )}
        <Field label="ملاحظة">
          <Input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
