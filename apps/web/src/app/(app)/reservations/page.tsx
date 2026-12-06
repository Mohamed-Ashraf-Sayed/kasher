'use client';

import { openDrawerForCashIn } from '@/lib/printer';
import { useState } from 'react';
import useSWR from 'swr';
import { BookmarkCheck, CalendarClock, HandCoins, Plus, Trash2 } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, priceNow, saleNumber, sum } from '@/lib/format';
import type { MoneyMethod, Product, Sale, StoreSettings } from '@/lib/types';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, StatCard, StatGrid, TableCard, Tabs, cx, table, useAction } from '@/components/ui';
import { ProductPicker } from '@/components/product-picker';
import { MethodSelect, PieceGrid, piecesOf, type Quantities } from '@/components/pieces';
import { Receipt } from '@/components/receipt';

type Status = 'OPEN' | 'COMPLETED' | 'CANCELLED';

interface Reservation {
  id: string;
  seq: number;
  status: Status;
  total: string;
  deposit: string;
  note: string | null;
  expiresAt: string | null;
  createdAt: string;
  customer: { id: string; name: string; phone: string };
  items: { id: string; name: string; color: string; size: string; unitPrice: string; quantity: number }[];
}

const number = (seq: number) => `H-${String(seq).padStart(4, '0')}`;

export default function ReservationsPage() {
  const [status, setStatus] = useState<Status>('OPEN');
  const { data: open, mutate: reloadOpen } = useSWR<Reservation[]>('/reservations?status=OPEN', fetcher);
  const { data: shown, mutate: reloadShown } = useSWR<Reservation[]>(`/reservations?status=${status}`, fetcher, { keepPreviousData: true });
  const [adding, setAdding] = useState(false);
  const [completing, setCompleting] = useState<Reservation | null>(null);
  const [cancelling, setCancelling] = useState<Reservation | null>(null);
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const { data: store } = useSWR<StoreSettings>('/settings/store', fetcher);
  const reload = () => (reloadOpen(), reloadShown());

  const held = open ?? [];
  const late = held.filter((entry) => entry.expiresAt && new Date(entry.expiresAt).getTime() < Date.now());

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="الحجز بعربون"
        description="العميل يدفع عربون والقطعة تتشال من الرف باسمه لحد ما يرجع يكمّل الباقي ويستلم."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            حجز جديد
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={BookmarkCheck} accent label="حجوزات مفتوحة" value={num(held.length)} footer={`${num(sum(held, (entry) => sum(entry.items, (item) => item.quantity)))} قطعة متشالة`} />
        <StatCard icon={HandCoins} label="عربون معاك" value={egp(sum(held, (entry) => Number(entry.deposit)))} footer="مدفوع مقدّم من العملاء" />
        <StatCard icon={HandCoins} label="باقي هيتحصّل" value={egp(sum(held, (entry) => Number(entry.total) - Number(entry.deposit)))} footer="لما العملاء يستلموا" />
        <StatCard icon={CalendarClock} tone={late.length ? 'alert' : undefined} label="فات ميعادها" value={num(late.length)} footer="كلّم العميل أو الغي الحجز" />
      </StatGrid>

      <TableCard
        title="الحجوزات"
        tools={
          <Tabs
            label="حالة الحجز"
            value={status}
            onChange={setStatus}
            items={[
              { value: 'OPEN', label: 'مفتوحة', count: held.length },
              { value: 'COMPLETED', label: 'اتسلّمت' },
              { value: 'CANCELLED', label: 'ملغية' },
            ]}
          />
        }
      >
        {!shown ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Empty title={status === 'OPEN' ? 'مفيش حجوزات مفتوحة' : 'مفيش حجوزات هنا'} hint={status === 'OPEN' ? 'لما عميل يحب يحجز قطعة بعربون، سجّلها من «حجز جديد».' : undefined} />
        ) : (
          <div className="max-h-[calc(100dvh-26rem)] min-h-40 overflow-auto">
            <table className={cx(table.table, 'min-w-[760px]')}>
              <thead className="sticky top-0 z-10">
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>الحجز</th>
                  <th scope="col" className={table.th}>العميل</th>
                  <th scope="col" className={table.th}>القطع</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>الإجمالي</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>العربون</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>الباقي</th>
                  <th scope="col" className={table.th}><span className="sr-only">تسليم وإلغاء</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => {
                  const overdue = entry.status === 'OPEN' && entry.expiresAt && new Date(entry.expiresAt).getTime() < Date.now();
                  return (
                    <tr key={entry.id} className="hover:bg-hover">
                      <td className={table.td}>
                        <span dir="ltr" className="num block font-medium text-ink">{number(entry.seq)}</span>
                        <span className="num text-[13px] text-muted">{formatDate(entry.createdAt)}</span>
                      </td>
                      <td className={table.td}>
                        <span className="block font-medium text-ink">{entry.customer.name}</span>
                        <span dir="ltr" className="num text-[13px] text-muted">{entry.customer.phone}</span>
                      </td>
                      <td className={cx(table.td, 'max-w-[18rem]')}>
                        <span className="block truncate text-body">{entry.items.map((item) => `${item.name} (${item.color} / ${item.size})${item.quantity > 1 ? ` × ${item.quantity}` : ''}`).join('، ')}</span>
                        {entry.expiresAt && (
                          <span className={cx('text-[13px]', overdue ? 'font-medium text-selvedge' : 'text-muted')}>
                            {overdue ? 'فات ميعاده' : 'محجوز لحد'} <span className="num">{formatDate(entry.expiresAt)}</span>
                          </span>
                        )}
                      </td>
                      <td className={cx(table.td, 'num text-end whitespace-nowrap text-ink')}>{egp(entry.total)}</td>
                      <td className={cx(table.td, 'num text-end whitespace-nowrap text-ok')}>{egp(entry.deposit)}</td>
                      <td className={cx(table.td, 'num text-end font-medium whitespace-nowrap text-ink')}>{egp(Number(entry.total) - Number(entry.deposit))}</td>
                      <td className={cx(table.td, 'text-end whitespace-nowrap')}>
                        {entry.status === 'OPEN' ? (
                          <>
                            <Button size="sm" variant="quiet" onClick={() => setCancelling(entry)}>
                              إلغاء
                            </Button>
                            <Button size="sm" variant="primary" onClick={() => setCompleting(entry)}>
                              تسليم
                            </Button>
                          </>
                        ) : (
                          <Badge tone={entry.status === 'COMPLETED' ? 'ok' : 'neutral'}>{entry.status === 'COMPLETED' ? 'اتسلّم' : 'ملغي'}</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </TableCard>

      {adding && <NewReservationModal onClose={() => setAdding(false)} onDone={() => (setAdding(false), reload())} />}
      {completing && <CompleteModal reservation={completing} onClose={() => setCompleting(null)} onDone={(sale) => (setCompleting(null), reload(), setReceipt(sale))} />}
      {cancelling && <CancelModal reservation={cancelling} onClose={() => setCancelling(null)} onDone={() => (setCancelling(null), reload())} />}
      {receipt && (
        <Modal title={`فاتورة ${saleNumber(receipt.seq)}`} onClose={() => setReceipt(null)} footer={<Button variant="primary" onClick={() => setReceipt(null)}>تمام</Button>}>
          <Receipt sale={receipt} store={store} />
        </Modal>
      )}
    </div>
  );
}

interface Batch {
  product: Product;
  quantities: Quantities;
}

function NewReservationModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [searching, setSearching] = useState(false);
  const [form, setForm] = useState({ customerName: '', customerPhone: '', deposit: '', expiresAt: '', note: '' });
  const [method, setMethod] = useState<MoneyMethod>('CASH');

  const items = batches.flatMap((batch) => piecesOf(batch.product, batch.quantities));
  const total = sum(batches, (batch) => sum(piecesOf(batch.product, batch.quantities), (item) => item.quantity) * priceNow(batch.product));
  const deposit = Number(form.deposit) || 0;
  const valid = items.length > 0 && form.customerName.trim().length >= 2 && form.customerPhone.trim().length >= 6 && deposit <= total;

  if (searching) {
    return (
      <ProductPicker
        title="القطعة اللي هتتحجز"
        onClose={() => setSearching(false)}
        onPick={(product) => {
          setSearching(false);
          if (!batches.some((batch) => batch.product.id === product.id)) setBatches([...batches, { product, quantities: {} }]);
        }}
      />
    );
  }

  return (
    <Modal
      title="حجز جديد"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="me-auto self-center text-sm text-muted">
            {items.length > 0 && (
              <>
                الإجمالي <span className="num font-semibold text-ink">{egp(total)}</span>، الباقي بعد العربون <span className="num font-semibold text-ink">{egp(Math.max(0, total - deposit))}</span>
              </>
            )}
          </span>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!valid}
            onClick={async () =>
              (await run(
                () => api('/reservations', { body: { items, customerName: form.customerName, customerPhone: form.customerPhone, deposit, method, expiresAt: form.expiresAt || undefined, note: form.note || undefined } }),
                'اتسجّل الحجز والقطع اتشالت من الرف',
              )) && (deposit > 0 && method === 'CASH' && openDrawerForCashIn(), onDone())
            }
          >
            سجّل الحجز
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="اسم العميل">
          <Input autoFocus value={form.customerName} onChange={(event) => setForm({ ...form, customerName: event.target.value })} />
        </Field>
        <Field label="الموبايل">
          <Input dir="ltr" inputMode="tel" value={form.customerPhone} onChange={(event) => setForm({ ...form, customerPhone: event.target.value })} />
        </Field>
        <Field label="محجوز لحد يوم">
          <Input type="date" dir="ltr" value={form.expiresAt} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} />
        </Field>
        <Field label="العربون">
          <Input type="number" min={0} dir="ltr" value={form.deposit} onChange={(event) => setForm({ ...form, deposit: event.target.value })} />
        </Field>
        <Field label="طريقة دفع العربون">
          <MethodSelect value={method} onChange={setMethod} />
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
        </Field>
      </div>
      {deposit > total && items.length > 0 && <div className="mt-3"><ErrorNote message="العربون أكبر من قيمة القطع المحجوزة." /></div>}

      {batches.map((batch) => (
        <section key={batch.product.id} className="mt-5 rounded-tag border border-line p-4">
          <div className="mb-3 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="truncate font-semibold">{batch.product.name}</h3>
              <p className="num text-sm text-muted">
                {batch.product.modelCode}، {egp(priceNow(batch.product))} للقطعة
              </p>
            </div>
            <button type="button" aria-label={`شيل ${batch.product.name}`} onClick={() => setBatches(batches.filter((other) => other !== batch))} className="p-2 text-muted hover:text-selvedge">
              <Trash2 className="size-4" />
            </button>
          </div>
          <PieceGrid product={batch.product} quantities={batch.quantities} onChange={(quantities) => setBatches(batches.map((other) => (other === batch ? { ...batch, quantities } : other)))} />
        </section>
      ))}
      <Button className="mt-4" onClick={() => setSearching(true)}>
        <Plus className="size-4" aria-hidden />
        {batches.length === 0 ? 'اختار القطعة' : 'موديل كمان'}
      </Button>
    </Modal>
  );
}

function CompleteModal({ reservation, onClose, onDone }: { reservation: Reservation; onClose: () => void; onDone: (sale: Sale) => void }) {
  const { busy, run } = useAction();
  const [method, setMethod] = useState<MoneyMethod>('CASH');
  const rest = Number(reservation.total) - Number(reservation.deposit);
  async function complete() {
    const sale = await run(() => api<Sale>(`/reservations/${reservation.id}/complete`, { body: { method } }), 'اتسلّم الحجز واتعملت الفاتورة');
    if (sale) onDone(sale);
  }
  return (
    <Modal
      title={`تسليم حجز ${reservation.customer.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} onClick={complete}>
            حصّل {egp(rest)} وسلّم
          </Button>
        </>
      }
    >
      <ul className="divide-y divide-line">
        {reservation.items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1 truncate">
              {item.name} <span className="text-muted">({item.color} / {item.size})</span>
            </span>
            <span className="num text-muted">× {item.quantity}</span>
            <span className="num w-24 text-end font-medium">{egp(Number(item.unitPrice) * item.quantity)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 space-y-1.5 rounded-[10px] bg-subtle px-4 py-3">
        <div className="flex justify-between"><dt className="text-muted">الإجمالي</dt><dd className="num">{egp(reservation.total)}</dd></div>
        <div className="flex justify-between"><dt className="text-muted">العربون المدفوع</dt><dd className="num text-ok">{egp(reservation.deposit)}</dd></div>
        <div className="flex justify-between text-[17px] font-semibold"><dt>الباقي</dt><dd className="num">{egp(rest)}</dd></div>
      </dl>
      {rest > 0 && (
        <div className="mt-4">
          <Field label="الباقي هيتدفع">
            <MethodSelect value={method} onChange={setMethod} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function CancelModal({ reservation, onClose, onDone }: { reservation: Reservation; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const deposit = Number(reservation.deposit);
  const [refund, setRefund] = useState(true);
  const [method, setMethod] = useState<MoneyMethod>('CASH');
  return (
    <Modal
      title={`إلغاء حجز ${reservation.customer.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>رجوع</Button>
          <Button variant="danger" busy={busy} onClick={async () => (await run(() => api(`/reservations/${reservation.id}/cancel`, { body: { refund, method } }), 'اتلغى الحجز والقطع رجعت الرف')) && onDone()}>
            الغي الحجز
          </Button>
        </>
      }
    >
      <p className="text-body">
        القطع هترجع الرف تاني.{deposit > 0 && <> العميل دافع عربون <span className="num font-semibold">{egp(deposit)}</span>.</>}
      </p>
      {deposit > 0 && (
        <div className="mt-4 space-y-3">
          <label className="flex items-center gap-3">
            <input type="radio" name="refund" className="size-4 accent-denim" checked={refund} onChange={() => setRefund(true)} />
            ردّ العربون للعميل دلوقتي
          </label>
          <label className="flex items-center gap-3">
            <input type="radio" name="refund" className="size-4 accent-denim" checked={!refund} onChange={() => setRefund(false)} />
            سيبه رصيد للعميل يشتري بيه بعدين
          </label>
          {refund && (
            <Field label="هيترد">
              <MethodSelect value={method} onChange={setMethod} />
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}
