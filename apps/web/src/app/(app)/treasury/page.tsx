'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Landmark, Plus, Smartphone, Vault } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { accountTypeLabels, daysAgoIso, egp, formatDateTime, num, paymentLabels, todayIso } from '@/lib/format';
import type { Account } from '@/lib/types';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Panel, PanelHeader, Select, cx, table, useAction } from '@/components/ui';
import { useAccounts } from '@/components/accounts';
import { useCan, useUser } from '@/components/shell';

interface Entries {
  opening: number;
  closing: number;
  totals: { in: number; out: number };
  rows: { id: string; date: string; kind: string; note: string | null; amount: number; balance: number }[];
}

const icons = { SAFE: Vault, BANK: Landmark, WALLET: Smartphone } as const;
const kinds: Record<string, string> = {
  SALE: 'بيع',
  SALE_REFUND: 'مرتجع بيع',
  ORDER_REFUND: 'مرتجع أونلاين',
  CARRIER_SETTLEMENT: 'توريد شركة شحن',
  SUPPLIER_PAYMENT: 'سداد مورد',
  PURCHASE: 'فاتورة شراء',
  EXPENSE: 'مصروف',
  CUSTOMER_PAYMENT: 'عميل',
  SHIFT_DEPOSIT: 'توريد وردية',
  TRANSFER: 'تحويل',
  MANUAL: 'يدوي',
};

export default function TreasuryPage() {
  const user = useUser();
  const allowed = useCan('treasury');
  const { all, mapping, reload } = useAccounts(allowed);
  const [selected, setSelected] = useState<string | null>(null);
  const [from, setFrom] = useState(daysAgoIso(30));
  const [to, setTo] = useState(todayIso());
  const [adding, setAdding] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [moving, setMoving] = useState<'IN' | 'OUT' | null>(null);
  const account = all.find((entry) => entry.id === selected) ?? all[0];
  const { data: entries, mutate: reloadEntries } = useSWR<Entries>(account ? `/accounts/${account.id}/entries?from=${from}&to=${to}` : null, fetcher, { keepPreviousData: true });
  const refresh = () => (reload(), reloadEntries());
  const { run } = useAction();

  if (user.id && !allowed) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="الخزنة والبنك للمدير أو صاحب المحل." />
      </div>
    );
  }

  const total = all.filter((entry) => entry.active).reduce((sum, entry) => sum + (entry.balance ?? 0), 0);
  const setMapping = (key: 'CARD' | 'WALLET' | 'INSTAPAY', value: string) =>
    mapping && run(() => api('/settings/accounts', { method: 'PUT', body: { ...mapping, [key]: value || null } }), 'اتحفظ').then(() => reload());

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader
        title="الخزنة والبنك"
        description="فلوس المحل برّه درج الكاشير: الخزنة، حسابات البنك والمحافظ، وكل حركة دخلت أو خرجت."
        actions={
          <>
            <Button disabled={all.length < 2} onClick={() => setTransferring(true)}>
              <ArrowLeftRight className="size-4" aria-hidden />
              تحويل بين حسابين
            </Button>
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              حساب جديد
            </Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="space-y-4">
          <section className="rounded-card bg-denim-deep p-5 text-white shadow-xs">
            <p className="text-[13.5px] text-white/70">إجمالي الفلوس في كل الحسابات</p>
            <p className="num mt-1 text-[30px] leading-10 font-semibold">{egp(total)}</p>
          </section>

          <section className="rounded-card bg-surface p-2 shadow-xs">
            {all.length === 0 ? (
              <Loading />
            ) : (
              <ul className="lg:max-h-[calc(100dvh-36rem)] lg:min-h-36 lg:overflow-y-auto">
                {all.map((entry) => {
                  const Icon = icons[entry.type];
                  const active = entry.id === account?.id;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setSelected(entry.id)}
                        aria-current={active}
                        className={cx('flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-start transition-colors', active ? 'bg-denim-soft' : 'hover:bg-hover', !entry.active && 'opacity-55')}
                      >
                        <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-full', active ? 'bg-denim text-white' : 'bg-subtle text-ink')}>
                          <Icon className="size-5" strokeWidth={1.8} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-ink">{entry.name}</span>
                          <span className="text-[13px] text-muted">{entry.active ? accountTypeLabels[entry.type] : 'موقوف'}</span>
                        </span>
                        <span className={cx('num font-semibold whitespace-nowrap', (entry.balance ?? 0) < 0 ? 'text-selvedge' : 'text-ink')}>{num(entry.balance ?? 0)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {mapping && (
            <section className="rounded-card bg-surface p-5 shadow-xs">
              <h2 className="text-[15px] font-semibold text-ink">فلوس كل طريقة دفع بتدخل فين</h2>
              <div className="mt-3 space-y-3">
                {(['CARD', 'WALLET', 'INSTAPAY'] as const).map((method) => (
                  <label key={method} className="flex items-center gap-3 text-[14px] text-body">
                    <span className="w-16 shrink-0">{paymentLabels[method]}</span>
                    <Select value={mapping[method] ?? ''} onChange={(event) => setMapping(method, event.target.value)} aria-label={`حساب ${paymentLabels[method]}`}>
                      <option value="">مش مربوطة بحساب</option>
                      {all.filter((entry) => entry.active).map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
            </section>
          )}
        </div>

        <section className="min-w-0 rounded-card bg-surface p-3 shadow-xs sm:p-4">
          {!account ? (
            <Loading />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-subtle p-2.5 sm:gap-3">
                <h2 className="me-auto ps-2 text-[17px] font-semibold text-ink">حركة {account.name}</h2>
                <Input type="date" dir="ltr" className="w-36!" aria-label="من تاريخ" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
                <Input type="date" dir="ltr" className="w-36!" aria-label="إلى تاريخ" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
                <Button onClick={() => setMoving('OUT')}>
                  <ArrowUpFromLine className="size-4" aria-hidden />
                  سحب
                </Button>
                <Button variant="primary" onClick={() => setMoving('IN')}>
                  <ArrowDownToLine className="size-4" aria-hidden />
                  إيداع
                </Button>
              </div>

              {entries && (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 px-3 pt-4 text-[13.5px] sm:grid-cols-4">
                  {[
                    ['رصيد أول الفترة', entries.opening, 'text-ink'],
                    ['دخل', entries.totals.in, 'text-ok'],
                    ['خرج', entries.totals.out, 'text-selvedge'],
                    ['رصيد آخر الفترة', entries.closing, 'text-ink'],
                  ].map(([label, value, tone]) => (
                    <div key={label as string}>
                      <dt className="text-muted">{label}</dt>
                      <dd className={cx('num text-[18px] font-semibold', tone as string)}>{egp(value as number)}</dd>
                    </div>
                  ))}
                </dl>
              )}

              <div className="mt-3 max-h-[calc(100dvh-23.5rem)] min-h-40 overflow-auto">
                {!entries ? (
                  <Loading />
                ) : entries.rows.length === 0 ? (
                  <Empty title="مفيش حركات في الفترة دي" hint="الإيداع والسحب والسداد للموردين وتوريد الورديات بيظهروا هنا." />
                ) : (
                  <table className={cx(table.table, 'min-w-[620px]')}>
                    <thead className="sticky top-0 z-10">
                      <tr className={table.headRow}>
                        <th scope="col" className={table.th}>الوقت</th>
                        <th scope="col" className={table.th}>النوع</th>
                        <th scope="col" className={table.th}>البيان</th>
                        <th scope="col" className={cx(table.th, 'text-end')}>المبلغ</th>
                        <th scope="col" className={cx(table.th, 'text-end')}>الرصيد</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...entries.rows].reverse().map((row) => (
                        <tr key={row.id}>
                          <td className={cx(table.td, 'num whitespace-nowrap text-muted')}>{formatDateTime(row.date)}</td>
                          <td className={table.td}>
                            <Badge tone={row.amount > 0 ? 'ok' : 'neutral'}>{kinds[row.kind] ?? row.kind}</Badge>
                          </td>
                          <td className={cx(table.td, 'text-body')}>{row.note}</td>
                          <td className={cx(table.td, 'num text-end font-medium whitespace-nowrap', row.amount > 0 ? 'text-ok' : 'text-selvedge')}>
                            <bdo dir="ltr">{row.amount > 0 ? '+' : '−'}{num(Math.abs(row.amount))}</bdo>
                          </td>
                          <td className={cx(table.td, 'num text-end whitespace-nowrap text-ink')}>{num(row.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {allowed && <OnlinePostings />}
      {adding && <AccountModal onClose={() => setAdding(false)} onDone={() => (setAdding(false), refresh())} />}
      {transferring && <TransferModal accounts={all.filter((entry) => entry.active)} from={account?.id} onClose={() => setTransferring(false)} onDone={() => (setTransferring(false), refresh())} />}
      {moving && account && <MoveModal account={account} direction={moving} onClose={() => setMoving(null)} onDone={() => (setMoving(null), refresh())} />}
    </div>
  );
}

function AccountModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ name: '', type: 'BANK' as Account['type'], openingBalance: '' });
  return (
    <Modal
      title="حساب جديد"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={form.name.trim().length < 2}
            onClick={async () => (await run(() => api('/accounts', { body: { name: form.name, type: form.type, openingBalance: Number(form.openingBalance) || 0 } }), 'اتضاف الحساب')) && onDone()}
          >
            أضف الحساب
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="اسم الحساب">
          <Input autoFocus placeholder="مثلاً: بنك مصر — جاري" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <Field label="النوع">
          <Select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as Account['type'] })}>
            <option value="SAFE">خزنة</option>
            <option value="BANK">حساب بنك</option>
            <option value="WALLET">محفظة إلكترونية</option>
          </Select>
        </Field>
        <Field label="الرصيد الحالي فيه" hint="المبلغ الموجود في الحساب دلوقتي قبل ما تبدأ تسجّل عليه.">
          <Input type="number" dir="ltr" value={form.openingBalance} onChange={(event) => setForm({ ...form, openingBalance: event.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function MoveModal({ account, direction, onClose, onDone }: { account: Account; direction: 'IN' | 'OUT'; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const value = Number(amount);
  const over = direction === 'OUT' && value > (account.balance ?? 0);
  return (
    <Modal
      title={`${direction === 'IN' ? 'إيداع في' : 'سحب من'} ${account.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!(value > 0) || note.trim().length < 2 || over}
            onClick={async () => (await run(() => api(`/accounts/${account.id}/entries`, { body: { direction, amount: value, note } }), direction === 'IN' ? 'اتسجّل الإيداع' : 'اتسجّل السحب')) && onDone()}
          >
            {direction === 'IN' ? 'سجّل الإيداع' : 'سجّل السحب'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-tag bg-canvas px-3 py-2">
          الرصيد الحالي: <span className="num font-semibold">{egp(account.balance ?? 0)}</span>
        </p>
        <Field label="المبلغ">
          <Input autoFocus type="number" min={0} dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="السبب">
          <Input placeholder={direction === 'IN' ? 'مثلاً: إيداع من المالك' : 'مثلاً: مسحوبات شخصية'} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {over && <ErrorNote message="المبلغ أكبر من الرصيد الموجود في الحساب." />}
      </div>
    </Modal>
  );
}

function TransferModal({ accounts, from, onClose, onDone }: { accounts: Account[]; from?: string; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [fromId, setFromId] = useState(from && accounts.some((entry) => entry.id === from) ? from : accounts[0].id);
  const [toId, setToId] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!toId || toId === fromId) setToId(accounts.find((entry) => entry.id !== fromId)?.id ?? '');
  }, [accounts, fromId, toId]);
  const source = accounts.find((entry) => entry.id === fromId);
  const value = Number(amount);
  const over = value > (source?.balance ?? 0);
  return (
    <Modal
      title="تحويل بين حسابين"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!(value > 0) || !toId || over}
            onClick={async () => (await run(() => api('/accounts/transfer', { body: { fromId, toId, amount: value, note: note || undefined } }), 'اتسجّل التحويل')) && onDone()}
          >
            حوّل
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="من">
            <Select value={fromId} onChange={(event) => setFromId(event.target.value)}>
              {accounts.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} — {egp(entry.balance ?? 0)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="إلى">
            <Select value={toId} onChange={(event) => setToId(event.target.value)}>
              {accounts.filter((entry) => entry.id !== fromId).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="المبلغ">
          <Input type="number" min={0} dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Input placeholder="مثلاً: إيداع إيراد الأسبوع في البنك" value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {over && <ErrorNote message="المبلغ أكبر من رصيد الحساب اللي بتحوّل منه." />}
      </div>
    </Modal>
  );
}


interface Posting {
  seq: number;
  method: string;
  accountName: string;
  amount: number;
  note: string;
  userName: string;
  reference: string | null;
  createdAt: string;
}

function OnlinePostings() {
  const { data, error } = useSWR<Posting[]>('/online-postings', fetcher, { refreshInterval: 30000 });
  const [query, setQuery] = useState('');
  const rows = data?.filter(r => [r.note, r.reference, r.userName, r.accountName, '#' + r.seq].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Panel className="mt-4">
      <PanelHeader title="مرتجعات الأونلاين وتحصيل الشحن" hint="آخر ١٠٠ عملية · الخصم من شركة الشحن يقلّل مستحقاتها فقط"
        action={<Input aria-label="بحث في عمليات الأونلاين" placeholder="رقم الطلب أو المرجع" value={query} onChange={e => setQuery(e.target.value)} />} />
      {error ? <ErrorNote message="تعذّر تحميل سجل العمليات" /> : !rows ? <Loading /> : rows.length === 0 ?
        <Empty title={query ? 'مفيش عمليات مطابقة' : 'مفيش حركات مرتبطة لسه'} hint="أي رد مبلغ أو توريد جديد هيظهر هنا برقم العملية واسم الموظف." /> :
        <div className="max-h-96 overflow-auto">
          <table className={cx(table.table, 'min-w-[740px]')}>
            <thead className="sticky top-0"><tr className={table.headRow}>
              {['العملية','التفاصيل','الحساب','الموظف','المبلغ'].map(label => <th key={label} scope="col" className={table.th}>{label}</th>)}
            </tr></thead>
            <tbody>{rows.map(r => <tr key={r.seq}>
              <td className={cx(table.td, 'whitespace-nowrap')}>#{r.seq}<div className="num text-xs text-muted">{formatDateTime(r.createdAt)}</div></td>
              <td className={table.td}>{r.note}{r.reference && <div className="text-xs text-muted">مرجع التحويل {r.reference}</div>}</td>
              <td className={table.td}>{r.method === 'CARRIER' ? 'مستحقات الشحن · ' : r.method === 'INSTAPAY' ? 'إنستاباي · ' : ''}{r.accountName}</td>
              <td className={table.td}>{r.userName}</td>
              <td className={cx(table.td,'num whitespace-nowrap font-bold',r.amount > 0 ? 'text-ok' : 'text-selvedge')}>{r.amount > 0 ? '+' : '−'}{egp(Math.abs(r.amount))}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </Panel>
  );
}
