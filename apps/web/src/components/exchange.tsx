'use client';

import { useOnlinePayment, type OnlinePayment } from '@/components/online-payment';

import { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { egp, num, paymentLabels, priceNow, sum } from '@/lib/format';
import type { PaymentMethod, Product, Variant } from '@/lib/types';
import { Button, Modal, Swatch, cx, useAction, useToast } from './ui';
import { VariantMatrix, matrixFromVariants } from './matrix';
import { ProductPicker } from './product-picker';

interface NewLine {
  variant: Variant;
  product: Product;
  quantity: number;
}

interface Props {
  /** Value of the pieces coming back. */
  credit: number;
  /** Payment method to start on (store exchanges). */
  defaultMethod?: PaymentMethod;
  /** Online exchange: the difference is collected on delivery, so there is a shipping fee and no payment method. */
  online?: boolean;
  carrierDue?: number;
  returnCost?: number;
  submit: (items: { variantId: string; quantity: number }[], method: PaymentMethod, shippingFee: number, refundMethod: PaymentMethod, payment?: OnlinePayment) => Promise<unknown>;
  /** Ways the leftover value may go back to the customer (store exchanges). */
  refundMethods?: PaymentMethod[];
  onClose: () => void;
  onDone: (result: unknown) => void;
}

const methods: PaymentMethod[] = ['CASH', 'CARD', 'INSTAPAY', 'WALLET'];

/** Swap returned pieces for other pieces. The returned value is credit on the new invoice. */
export function ExchangeModal({ credit, defaultMethod = 'CASH', online, carrierDue = 0, returnCost = 0, submit, refundMethods = methods, onClose, onDone }: Props) {
  const notify = useToast();
  const { busy, run } = useAction();
  const [lines, setLines] = useState<NewLine[]>([]);
  const [searching, setSearching] = useState(false);
  const [choosing, setChoosing] = useState<Product | null>(null);
  const [method, setMethod] = useState<PaymentMethod>(defaultMethod);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('CASH');
  const [shipping, setShipping] = useState('');
  const shippingFee = online ? Number(shipping) || 0 : 0;

  const priceOf = (line: NewLine) => Number(line.variant.price ?? priceNow(line.product));
  const subtotal = sum(lines, (line) => priceOf(line) * line.quantity);
  const toPay = Math.max(0, Math.round((subtotal - credit) * 100) / 100) + shippingFee;
  const toRefund = Math.max(0, Math.round((credit - subtotal) * 100) / 100);

  const payment = useOnlinePayment(online && lines.length ? toRefund + returnCost : 0, carrierDue);

  function add(product: Product, variant: Variant) {
    setLines((current) => {
      const existing = current.find((line) => line.variant.id === variant.id);
      if ((existing?.quantity ?? 0) + 1 > variant.quantity) {
        notify(`المتاح ${variant.quantity} بس`, 'error');
        return current;
      }
      return existing
        ? current.map((line) => (line === existing ? { ...line, quantity: line.quantity + 1 } : line))
        : [...current, { variant, product, quantity: 1 }];
    });
    setChoosing(null);
  }

  const change = (variantId: string, delta: number) =>
    setLines((current) =>
      current.flatMap((line) => {
        if (line.variant.id !== variantId) return [line];
        const quantity = line.quantity + delta;
        return quantity <= 0 || quantity > line.variant.quantity ? (quantity <= 0 ? [] : [line]) : [{ ...line, quantity }];
      }),
    );

  async function confirm() {
    const done = await run(
      () => submit(lines.map((line) => ({ variantId: line.variant.id, quantity: line.quantity })), method, shippingFee, refundMethod, payment.payment),
      online ? 'اتسجّل طلب الاستبدال' : 'اتسجّل الاستبدال',
    );
    if (done) onDone(done);
  }

  if (searching) return <ProductPicker title="القطعة البديلة" onClose={() => setSearching(false)} onPick={(product) => (setSearching(false), setChoosing(product))} />;

  if (choosing) {
    return (
      <Modal title={choosing.name} onClose={() => setChoosing(null)} wide>
        <p className="mb-4 text-muted">دوس على المقاس اللي العميل هياخده.</p>
        <VariantMatrix
          {...matrixFromVariants(choosing.variants)}
          onPick={(color, size) => {
            const variant = choosing.variants.find((v) => v.color === color && v.size === size);
            if (variant) add(choosing, variant);
          }}
        />
      </Modal>
    );
  }

  return (
    <Modal
      title="استبدال"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={lines.length === 0 || payment.missing} onClick={confirm}>
            {toPay > 0 ? `استبدل — ${online ? 'يتحصّل' : 'العميل يدفع'} ${egp(toPay)}` : toRefund > 0 ? `استبدل — ردّ ${egp(toRefund)}${online ? '' : ` ${paymentLabels[refundMethod]}`}` : 'استبدل'}
          </Button>
        </>
      }
    >
      <p className="rounded-tag bg-canvas px-3 py-2">
        رصيد القطع المرتجعة: <span className="num font-semibold">{egp(credit)}</span>
      </p>

      <ul className="mt-3 divide-y divide-line">
        {lines.map((line) => (
          <li key={line.variant.id} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{line.product.name}</p>
              <p className="flex items-center gap-1.5 text-sm text-muted">
                <Swatch hex={line.variant.colorHex} size={11} />
                {line.variant.color}
                <span className="num rounded-md bg-subtle px-1.5 py-px text-xs font-medium text-body ring-1 ring-line ring-inset">{line.variant.size}</span>
              </p>
            </div>
            <div className="flex items-center rounded-tag border border-line">
              <button type="button" onClick={() => change(line.variant.id, -1)} aria-label={line.quantity === 1 ? 'شيل' : 'قلّل الكمية'} className="flex size-8 items-center justify-center text-muted hover:text-selvedge">
                {line.quantity === 1 ? <Trash2 className="size-4" /> : <Minus className="size-4" />}
              </button>
              <span className="num w-7 text-center font-semibold">{line.quantity}</span>
              <button type="button" onClick={() => change(line.variant.id, 1)} aria-label="زوّد الكمية" className="flex size-8 items-center justify-center text-muted hover:text-denim">
                <Plus className="size-4" />
              </button>
            </div>
            <span className="num w-20 text-end font-semibold">{num(priceOf(line) * line.quantity)}</span>
          </li>
        ))}
      </ul>
      <Button className="mt-2" onClick={() => setSearching(true)}>
        <Plus className="size-4" aria-hidden />
        {lines.length === 0 ? 'اختار القطعة البديلة' : 'قطعة كمان'}
      </Button>

      {lines.length > 0 && (
        <>
          <dl className="mt-4 space-y-1 border-t border-line pt-3">
            <div className="flex justify-between text-muted">
              <dt>القطع الجديدة</dt>
              <dd className="num">{egp(subtotal)}</dd>
            </div>
            <div className="flex justify-between text-muted">
              <dt>رصيد المرتجع</dt>
              <dd className="num">− {egp(Math.min(credit, subtotal))}</dd>
            </div>
            <div className={cx('flex justify-between font-display text-lg font-semibold', toRefund > 0 && 'text-warn')}>
              <dt>{toRefund > 0 && toPay === 0 ? 'يترد للعميل' : online ? 'يتحصّل عند الاستلام' : 'فرق السعر على العميل'}</dt>
              <dd className="num">{egp(toRefund > 0 && toPay === 0 ? toRefund : toPay)}</dd>
            </div>
          </dl>
          {online && (
            <label className="mt-3 flex items-center justify-between gap-3 text-sm">
              مصاريف شحن البديل
              <input type="number" min={0} dir="ltr" placeholder="0" value={shipping} onChange={(event) => setShipping(event.target.value)} className="num h-9 w-24 rounded-tag border border-line bg-surface px-2 text-center focus:border-denim focus:outline-none" />
            </label>
          )}
          {online && payment.fields}
          {toRefund > 0 && toPay === 0 && !online && (
            <div className="mt-3">
              <p className="mb-1.5 text-sm font-medium">طريقة رد الفرق للعميل</p>
              <div className="grid grid-cols-4 gap-1" role="group" aria-label="طريقة رد الفرق">
                {refundMethods.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={refundMethod === value}
                    onClick={() => setRefundMethod(value)}
                    className={cx('h-9 rounded-tag border text-sm font-medium transition-colors', refundMethod === value ? 'border-denim bg-denim-soft text-denim' : 'border-line text-muted hover:border-denim')}
                  >
                    {paymentLabels[value]}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-sm text-muted">{refundMethod === 'CASH' ? 'يُخصم من درج الوردية' : refundMethod === 'CREDIT' ? 'يُضاف إلى حساب العميل' : `يُحوَّل للعميل ويُخصم من حساب ${paymentLabels[refundMethod]}، ولا يخرج من الدرج`}</p>
            </div>
          )}
          {toPay > 0 && !online && (
            <div className="mt-3 grid grid-cols-4 gap-1" role="group" aria-label="طريقة دفع الفرق">
              {methods.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={method === value}
                  onClick={() => setMethod(value)}
                  className={cx(
                    'h-9 rounded-tag border text-sm font-medium transition-colors',
                    method === value ? 'border-denim bg-denim-soft text-denim' : 'border-line text-muted hover:border-denim',
                  )}
                >
                  {paymentLabels[value]}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
