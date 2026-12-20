'use client';

import { readInvoiceLink } from '@/lib/invoice-links';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, paymentLabels, saleNumber, sum } from '@/lib/format';
import type { PaymentMethod, ReturnSettings, Sale, StoreSettings } from '@/lib/types';
import { useCan } from '@/components/shell';
import { Minus, Plus, Printer } from 'lucide-react';
import { Button, Input, Modal, Select, cx, useAction, useToast } from '@/components/ui';
import { Receipt } from '@/components/receipt';
import { printReceipt, printerSettings, printRoll } from '@/lib/printer';
import { ExchangeModal } from '@/components/exchange';

/** Why this invoice cannot be refunded or exchanged under the shop's terms; empty when it can. */
export function returnBlocks(sale: Sale, terms: ReturnSettings | undefined, picked: string[], unlimited: boolean) {
  if (!terms || unlimited) return { refund: '', exchange: '' };
  const age = Math.floor((Date.now() - new Date(sale.createdAt).getTime()) / 86_400_000);
  const discounted =
    !terms.discountedReturnable &&
    sale.items.some((item) => picked.includes(item.id) && (Number(sale.discount) > 0 || item.listPrice !== null))
      ? 'قطع الخصم مش بترجع'
      : '';
  return {
    refund: !terms.refundAllowed ? 'المحل مش بيرجّع فلوس، استبدال بس' : age > terms.refundDays ? `استرجاع الفلوس خلال ${num(terms.refundDays)} يوم بس` : discounted,
    exchange: age > terms.exchangeDays ? (terms.exchangeDays > 0 ? `الاستبدال خلال ${num(terms.exchangeDays)} يوم بس` : 'المحل مش بيستبدل') : discounted,
  };
}

const REASONS = ['المقاس غير مناسب', 'عيب في القطعة', 'اللون مختلف عن المطلوب', 'العميل غيّر رأيه', 'سبب آخر'];

/** One invoice: its pieces, and taking some of them back for money or for other pieces. */
export function SaleModal({ sale, onClose, onChanged, returnId }: { returnId?: string; sale: Sale; onClose: () => void; onChanged: () => void }) {
  const { busy, run } = useAction();
  const [returned, setReturned] = useState(() => returnId ? sale.returns?.find((entry) => entry.id === returnId) : undefined);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
  // A discounted invoice refunds what was actually paid for each piece.
  const paidRatio = Number(sale.subtotal) > 0 ? (Number(sale.subtotal) - Number(sale.discount)) / Number(sale.subtotal) : 1;
  const [exchanging, setExchanging] = useState(false);
  /** The exchange invoice just made, shown so it can be printed and handed over. */
  const [exchanged, setExchanged] = useState<Sale | null>(null);
  const notify = useToast();
  const { data: store } = useSWR<StoreSettings>('/settings/store', fetcher);
  // Money goes back in cash or by transfer, whichever the customer takes; on account only when the invoice was on account.
  const refundMethods: PaymentMethod[] = ['CASH', 'INSTAPAY', 'WALLET', 'CARD', ...(sale.paymentMethod === 'CREDIT' ? (['CREDIT'] as PaymentMethod[]) : [])];
  const [refundBy, setRefundBy] = useState<PaymentMethod>(sale.paymentMethod);
  const [reasonKind, setReasonKind] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const reason = (reasonKind === 'سبب آخر' ? reasonNote : [reasonKind, reasonNote.trim()].filter(Boolean).join(' — ')).trim();
  const pieces = sum(Object.values(quantities), (quantity) => quantity);
  const ready = pieces > 0 && reason.length >= 2;
  const { data: terms } = useSWR<ReturnSettings>('/settings/returns', fetcher);
  const unlimited = useCan('unlimited');
  const age = Math.floor((Date.now() - new Date(sale.createdAt).getTime()) / 86_400_000);
  const blocks = returnBlocks(sale, terms, items.map((entry) => entry.itemId), unlimited);
  const refund =
    Math.round(sum(items, (entry) => entry.quantity * Number(sale.items.find((item) => item.id === entry.itemId)?.unitPrice ?? 0)) * paidRatio * 100) / 100;

  const setPicked = (id: string, quantity: number) => setQuantities({ ...quantities, [id]: quantity });

  async function returnItems() {
    const updated = await run(() => api<Sale & { returnId: string }>(`/sales/${sale.id}/return`, { body: { items, reason, method: refundBy } }), `رجعت ${num(pieces)} قطعة للمخزون واتخصم ${egp(refund)} من ${refundBy === 'CASH' ? 'الدرج' : paymentLabels[refundBy]}`);
    if (updated) {
      setReturned(updated.returns?.find((entry) => entry.id === updated.returnId));
      setQuantities({});
      setReasonKind('');
      setReasonNote('');
      onChanged();
    }
  }

  if (returned) {
    const receipt = { ...sale, returnEntry: returned };
    const print = () => {
      if (!printerSettings().enabled) return printRoll();
      printReceipt(receipt, store, false).catch((error) => notify(error instanceof Error ? error.message : 'الطابعة لا ترد', 'error'));
    };
    return (
      <Modal title="فاتورة مرتجع" onClose={onClose} footer={
        <>
          <Button onClick={print}><Printer className="size-4" />طباعة المرتجع</Button>
          <Button variant="primary" onClick={onClose}>تم</Button>
        </>
      }>
        <Receipt sale={receipt} store={store} />
      </Modal>
    );
  }

  if (exchanged) {
    const print = () => {
      const printer = printerSettings();
      if (!printer.enabled) return printRoll();
      const cash = exchanged.paymentMethod === 'CASH' && Number(exchanged.total) > 0;
      const cashBack = exchanged.tookBack?.method === 'CASH' && Number(exchanged.tookBack.amount) > 0;
      printReceipt(exchanged, store, printer.openDrawer && (cash || cashBack)).catch((failure) => notify(failure instanceof Error ? failure.message : 'الطابعة لا ترد', 'error'));
    };
    return (
      <Modal
        title={`فاتورة استبدال ${saleNumber(exchanged.seq)}`}
        onClose={onClose}
        footer={
          <>
            <Button onClick={print}>
              <Printer className="size-4" aria-hidden />
              طباعة
            </Button>
            <Button variant="primary" onClick={onClose}>
              تم
            </Button>
          </>
        }
      >
        <Receipt sale={exchanged} store={store} />
      </Modal>
    );
  }

  if (exchanging) {
    return (
      <ExchangeModal
        credit={refund}
        defaultMethod={sale.paymentMethod}
        refundMethods={refundMethods}
        submit={(newItems, method, _shipping, refundMethod) => api(`/sales/${sale.id}/exchange`, { body: { returns: items, items: newItems, paymentMethod: method, refundMethod, reason } })}
        onClose={() => setExchanging(false)}
        onDone={(result) => {
          setExchanging(false);
          setQuantities({});
          onChanged();
          const made = (result as { sale?: Sale } | undefined)?.sale;
          if (made) setExchanged(made);
          else onClose();
        }}
      />
    );
  }

  return (
    <Modal
      title={`فاتورة ${saleNumber(sale.seq)}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إغلاق</Button>
          <Button busy={busy} disabled={!ready || Boolean(blocks.refund)} onClick={returnItems}>
            {refund > 0 ? `مرتجع — ردّ ${egp(refund)}` : 'مرتجع بفلوس'}
          </Button>
          <Button variant="primary" disabled={!ready || Boolean(blocks.exchange)} onClick={() => setExchanging(true)}>
            استبدال بقطعة تانية
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        {formatDateTime(sale.createdAt)} — {sale.cashier.name} — {paymentLabels[sale.paymentMethod]}
      </p>
      {sale.tookBack ? (
        <div className="mb-3 rounded-tag border border-line px-3 py-2.5 text-sm">
          <p className="font-semibold text-ink">
            فاتورة استبدال من فاتورة <span dir="ltr" className="num">{saleNumber(sale.tookBack.sale.seq)}</span>
          </p>
          {sale.tookBack.sale.createdAt && <p>تاريخ الشراء الأصلي {formatDateTime(sale.tookBack.sale.createdAt)}</p>}
          <ul className="mt-1 text-muted">
            {(sale.tookBack.items ?? []).map((piece, index) => (
              <li key={index} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">
                  رجع: {piece.name} — {piece.color} / <span className="num">{piece.size}</span> × <span className="num">{num(piece.quantity)}</span>
                </span>
                <span className="num shrink-0">{egp(piece.value)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 flex justify-between gap-3 font-medium">
            <span>{Number(sale.tookBack.amount) > 0 ? `فرق مردود للعميل — ${paymentLabels[sale.tookBack.method]}` : Number(sale.total) > 0 ? `فرق دفعه العميل — ${paymentLabels[sale.paymentMethod]}` : 'استبدال بنفس القيمة'}</span>
            <span className="num">{egp(Number(sale.tookBack.amount) > 0 ? sale.tookBack.amount : sale.total)}</span>
          </p>
        </div>
      ) : (
        Number(sale.exchangeCredit) > 0 && <p className="mb-2 text-sm text-muted">فاتورة استبدال — رصيد المرتجع <span className="num">{egp(sale.exchangeCredit)}</span></p>
      )}
      {terms && (
        <div className="mb-3 rounded-tag border border-line bg-subtle px-3 py-2.5 text-sm">
          <p className="font-semibold text-ink">
            شروط المحل: استبدال خلال <span className="num">{num(terms.exchangeDays)}</span> يوم
            {terms.refundAllowed ? <>، واسترجاع الفلوس خلال <span className="num">{num(terms.refundDays)}</span> يوم</> : '، من غير استرجاع فلوس'}
            {!terms.discountedReturnable && '، وقطع الخصم مش بترجع'}
          </p>
          <p className="mt-0.5 text-muted">
            الفاتورة دي بقالها <span className="num">{num(age)}</span> يوم
            {unlimited && (age > terms.exchangeDays || age > terms.refundDays || !terms.refundAllowed) && ' — حسابك يقدر يعدّي الشروط'}
          </p>
          {(blocks.refund || blocks.exchange) && (
            <p className="mt-1 font-medium text-selvedge">
              {[blocks.refund && `مرتجع الفلوس: ${blocks.refund}`, blocks.exchange && blocks.exchange !== blocks.refund && `الاستبدال: ${blocks.exchange}`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      )}
      <p className="mb-1 text-sm text-muted">اختار القطع اللي راجعة بس، والباقي يفضل في الفاتورة زي ما هو.</p>
      <ul className="divide-y divide-line">
        {sale.items.map((item) => {
          const max = item.quantity - item.returnedQty;
          const picked = quantities[item.id] ?? 0;
          return (
            <li key={item.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.name}</p>
                <p className="text-sm text-muted">
                  {item.color} / <span className="num">{item.size}</span> × <span className="num">{item.quantity}</span>
                  {item.returnedQty > 0 && <span className="ms-2 text-warn">رجع {item.returnedQty}</span>}
                </p>
              </div>
              <span className="num w-20 text-end">
                {num(Number(item.unitPrice) * item.quantity)}
                {item.listPrice && <s className="block text-xs text-muted">{num(Number(item.listPrice) * item.quantity)}</s>}
              </span>
              {max > 0 && (
                <div className={`flex items-center gap-1 rounded-tag p-1 ${picked > 0 ? 'bg-denim/10 ring-1 ring-denim/30' : 'bg-subtle'}`}>
                  <button type="button" aria-label={`قلّل المرتجع من ${item.name}`} disabled={picked === 0} onClick={() => setPicked(item.id, picked - 1)} className="grid size-9 place-items-center rounded-tag bg-surface text-ink ring-1 ring-line disabled:opacity-40">
                    <Minus className="size-4" />
                  </button>
                  <span className="num w-14 text-center text-sm font-semibold" aria-label={`راجع من ${item.name}`}>
                    {num(picked)} <span className="font-normal text-muted">من {num(max)}</span>
                  </span>
                  <button type="button" aria-label={`رجّع قطعة من ${item.name}`} disabled={picked >= max} onClick={() => setPicked(item.id, picked + 1)} className="grid size-9 place-items-center rounded-tag bg-surface text-ink ring-1 ring-line disabled:opacity-40">
                    <Plus className="size-4" />
                  </button>
                </div>
              )}
              {max === 0 && <span className="text-sm text-muted">رجعت كلها</span>}
            </li>
          );
        })}
      </ul>
      {pieces > 0 && (
        <div className="mt-3 rounded-card bg-subtle p-3 ring-1 ring-line">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm font-medium">
              سبب الارتجاع
              <Select value={reasonKind} onChange={(event) => setReasonKind(event.target.value)} className="mt-1 w-full">
                <option value="">اختار السبب</option>
                {REASONS.map((entry) => (
                  <option key={entry}>{entry}</option>
                ))}
              </Select>
            </label>
            <label className="text-sm font-medium">
              {reasonKind === 'سبب آخر' ? 'اكتب السبب' : 'ملاحظة (اختياري)'}
              <Input value={reasonNote} maxLength={80} onChange={(event) => setReasonNote(event.target.value)} className="mt-1 w-full" />
            </label>
          </div>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">هيرجع للمخزون</dt>
              <dd className="num font-semibold">{num(pieces)} قطعة</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">هيتخصم من {refundBy === 'CASH' ? 'درج الوردية' : refundBy === 'CREDIT' ? 'حساب العميل' : `حساب ${paymentLabels[refundBy]}`}</dt>
              <dd className="num font-semibold text-selvedge">− {egp(refund)}</dd>
            </div>
          </dl>
          <p className="mt-3 mb-1.5 text-sm font-medium">طريقة رد المبلغ للعميل</p>
          <div className="flex flex-wrap gap-1" role="group" aria-label="طريقة رد المبلغ">
            {refundMethods.map((value) => (
              <button key={value} type="button" aria-pressed={refundBy === value} onClick={() => setRefundBy(value)} className={cx('h-9 min-w-20 flex-1 rounded-tag border bg-surface text-sm font-medium transition-colors', refundBy === value ? 'border-denim bg-denim-soft text-denim' : 'border-line text-muted hover:border-denim')}>
                {paymentLabels[value]}
              </button>
            ))}
          </div>
        </div>
      )}
      {sale.returns && sale.returns.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="mb-1 font-semibold">مرتجعات سابقة على الفاتورة</p>
          <ul className="space-y-1 text-muted">
            {sale.returns.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2">
                <Button size="sm" onClick={() => setReturned(entry)}>عرض المرتجع وطباعته</Button>
                <span>
                  {formatDateTime(entry.createdAt)}
                  {entry.pieces > 0 && <> — <span className="num">{num(entry.pieces)}</span> قطعة</>}
                  {entry.reason && <> — {entry.reason}</>}
                </span>
                <span className="num shrink-0">
                  {entry.exchangeSale && <>استبدال بفاتورة <span dir="ltr">{saleNumber(entry.exchangeSale.seq)}</span>{Number(entry.amount) > 0 && ' · '}</>}
                  {Number(entry.amount) > 0 ? `− ${egp(entry.amount)} ${paymentLabels[entry.method]}` : !entry.exchangeSale && 'استبدال'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="mt-3 space-y-1 border-t border-line pt-3">
        {Number(sale.discount) > 0 && (
          <div className="flex justify-between text-muted">
            <dt>خصم</dt>
            <dd className="num">− {egp(sale.discount)}</dd>
          </div>
        )}
        <div className="flex justify-between font-display text-lg font-semibold">
          <dt>الإجمالي</dt>
          <dd className="num">{egp(sale.total)}</dd>
        </div>
      </dl>
    </Modal>
  );
}


/** Exact lookup, including invoices outside the latest 100 sales. Never fall back to another return. */
export function ScannedInvoice({ target, close, changed }: {
  target: NonNullable<ReturnType<typeof readInvoiceLink>>;
  close: () => void;
  changed: () => void;
}) {
  const { data, error, mutate, isLoading } = useSWR<Sale>(`/sales/invoice/${target.seq}`, fetcher, { shouldRetryOnError: false });
  if (error || !data || isLoading || (target.returnId && !data.returns?.some((entry) => entry.id === target.returnId))) {
    return (
      <Modal title="قراءة الفاتورة" onClose={close}>
        {error ? error.message : isLoading || !data ? 'جاري التحميل…' : 'المرتجع ده مش مسجل على الفاتورة دي'}
      </Modal>
    );
  }
  return <SaleModal key={target.returnId ?? data.id} sale={data} returnId={target.returnId ?? undefined}
    onClose={close} onChanged={() => { mutate(); changed(); }} />;
}

// Keyboard scanners send a URL character by character. Wait for the complete return ID.
export function useInvoiceScan(query: string) {
  const [complete, setComplete] = useState('');
  useEffect(() => {
    if (!readInvoiceLink(query)) return;
    const timer = setTimeout(() => setComplete(query), 300);
    return () => clearTimeout(timer);
  }, [query]);
  return complete === query ? readInvoiceLink(query) : null;
}
