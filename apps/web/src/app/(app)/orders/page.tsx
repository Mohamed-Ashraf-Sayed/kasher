'use client';

import { carrierBalance, useOnlinePayment } from '@/components/online-payment';

import { DemoWaybill } from '@/components/demo-waybill';
import { Suspense, useState } from 'react';
import type { ComponentType } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR, { useSWRConfig } from 'swr';
import { CircleCheck, Clock, ExternalLink, MapPin, MessageCircle, PackageOpen, Phone, Truck, Undo2 } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { daysLeft, daysText, egp, formatDate, num, orderNumber, statusLabels, whatsappLink } from '@/lib/format';
import type { Carrier, OnlineOrder } from '@/lib/types';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, SearchField, Select, cx, useAction } from '@/components/ui';
import { ExchangeModal } from '@/components/exchange';

const tabs = [
  { key: 'new', label: 'مستنية تتجهّز' },
  { key: 'shipping', label: 'مع شركة الشحن' },
  { key: 'window', label: 'في فترة المرتجع' },
  { key: 'closed', label: 'مقفولة' },
  { key: 'returned', label: 'مرتجعات وملغية' },
] as const;

type TabKey = (typeof tabs)[number]['key'];

const stageIcons: Record<TabKey, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  new: PackageOpen,
  shipping: Truck,
  window: Clock,
  closed: CircleCheck,
  returned: Undo2,
};

const emptyText: Record<TabKey, [string, string]> = {
  new: ['مفيش طلبات مستنية', 'أي طلب جديد من الموقع هيظهر هنا، وقطعه بتتخصم من المخزون في ساعتها.'],
  shipping: ['مفيش شحنات في الطريق', 'لما تسلّم طلب لشركة الشحن هيتنقل هنا.'],
  window: ['مفيش طلبات في فترة المرتجع', 'الطلب بيفضل هنا من يوم التسليم لحد ما فترة المرتجع تخلص.'],
  closed: ['مفيش طلبات مقفولة', 'الطلبات اللي فترة مرتجعها خلصت بتتقفل لوحدها.'],
  returned: ['مفيش مرتجعات', 'الطلبات اللي رجعت كلها أو اتلغت بتظهر هنا.'],
};

export default function OrdersPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Orders />
    </Suspense>
  );
}

function Orders() {
  const params = useSearchParams();
  const requested = params.get('tab') as TabKey | null;
  const [tab, setTab] = useState<TabKey>(tabs.some((item) => item.key === requested) ? requested! : 'new');
  const [query, setQuery] = useState('');
  const { mutate: mutateAll } = useSWRConfig();
  const { data: counts } = useSWR<Record<TabKey, number>>('/orders/counts', fetcher);
  const { data: orders } = useSWR<OnlineOrder[]>(`/orders?group=${tab}&q=${encodeURIComponent(query.trim())}`, fetcher, {
    keepPreviousData: true,
    refreshInterval: 30_000,
  });
  const [shipping, setShipping] = useState<OnlineOrder | null>(null);
  const [returning, setReturning] = useState<OnlineOrder | null>(null);

  const refresh = () => mutateAll((key) => typeof key === 'string' && key.startsWith('/orders'));

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader
        title="طلبات الأونلاين"
        description="كل طلب بيمشي من التجهيز للشحن، وبعد التسليم بيفضل معلّق طول فترة المرتجع قبل ما يتقفل."
      />

      {/* The stages are the tabs: each card counts the orders waiting there. */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" role="tablist" aria-label="حالة الطلب">
        {tabs.map((item) => {
          const active = tab === item.key;
          const Icon = stageIcons[item.key];
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.key)}
              className={cx(
                'rounded-card bg-surface p-4 text-start shadow-xs transition-[box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-denim',
                active ? 'shadow-[0_0_0_2px_var(--color-denim)]' : 'hover:shadow-[0_0_0_1px_var(--color-line-strong)]',
              )}
            >
              <span className="flex items-center gap-2.5">
                <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-full', active ? 'bg-denim text-white' : 'bg-subtle text-ink')}>
                  <Icon className="size-[18px]" strokeWidth={1.8} />
                </span>
                <span className="text-[14px] font-medium text-ink">{item.label}</span>
              </span>
              <span className="num mt-3 block text-[26px] leading-8 font-medium text-ink">{counts?.[item.key] ?? '—'}</span>
            </button>
          );
        })}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-surface p-2.5 shadow-xs">
        <h2 className="ps-2 text-[17px] font-semibold text-ink">{tabs.find((item) => item.key === tab)!.label}</h2>
        <SearchField value={query} onChange={setQuery} placeholder="اسم العميل، الموبايل، أو رقم التتبع" label="ابحث في الطلبات" className="w-full sm:w-80" />
      </div>

      {!orders ? (
        <Loading />
      ) : orders.length === 0 ? (
        <div className="rounded-card bg-surface shadow-xs">
          <Empty title={query ? 'مفيش طلب بالبيانات دي' : emptyText[tab][0]} hint={query ? undefined : emptyText[tab][1]} />
        </div>
      ) : (
        <ul className="space-y-3 xl:max-h-[calc(100dvh-25.1rem)] xl:min-h-40 xl:overflow-y-auto xl:pe-1">
          {orders.map((order) => (
            <OrderCard key={order.id} order={order} onShip={() => setShipping(order)} onReturn={() => setReturning(order)} onChanged={refresh} />
          ))}
        </ul>
      )}

      {shipping && <ShipModal order={shipping} onClose={() => setShipping(null)} onDone={() => (setShipping(null), refresh())} />}
      {returning && <ReturnModal order={returning} onClose={() => setReturning(null)} onDone={() => (setReturning(null), refresh())} />}
    </div>
  );
}

/** How far through the return window an order is. The bar fills as the deadline approaches. */
function ReturnWindow({ order }: { order: OnlineOrder }) {
  if (!order.deliveredAt || !order.returnDeadline) return null;
  const start = new Date(order.deliveredAt).getTime();
  const end = new Date(order.returnDeadline).getTime();
  const progress = Math.min(1, Math.max(0, (Date.now() - start) / (end - start)));
  const left = daysLeft(order.returnDeadline);
  const urgent = left <= 2;
  return (
    <div className="w-full sm:w-56">
      <div className="flex items-baseline justify-between text-sm">
        <span className={cx('font-medium', urgent ? 'text-warn' : 'text-ink')}>{left === 0 ? 'آخر يوم للمرتجع' : `فاضل ${daysText(left)}`}</span>
        <span className="text-muted">لحد {formatDate(order.returnDeadline)}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="المنقضي من فترة المرتجع">
        <div className={cx('h-full rounded-full', urgent ? 'bg-warn' : 'bg-denim')} style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}

function OrderCard({ order, onShip, onReturn, onChanged }: { order: OnlineOrder; onShip: () => void; onReturn: () => void; onChanged: () => void }) {
  const { busy, run } = useAction();
  const act = async (path: string, message: string) => {
    if (await run(() => api(`/orders/${order.id}/${path}`, { method: 'POST' }), message)) onChanged();
  };
  const tracking = order.shipment?.trackingNumber;
  const templateUrl = order.shipment?.carrier.trackingUrlTemplate;
  const simulated = tracking?.startsWith('DEMO-');
  const trackingUrl = tracking && !simulated && templateUrl?.startsWith('https://') && templateUrl.replace('{tracking}', encodeURIComponent(tracking));
  const inWindow = order.status === 'DELIVERED' || order.status === 'PARTIALLY_RETURNED';
  // A ready-written WhatsApp message for the stage the order is in. It opens in WhatsApp; staff press send.
  const { data: messages } = useSWR<{ shipped: string; delivered: string }>('/settings/messages', fetcher);
  const template = order.status === 'SHIPPED' ? messages?.shipped : inWindow ? messages?.delivered : undefined;
  const message = template
    ?.replaceAll('{name}', order.customerName)
    .replaceAll('{number}', order.externalNumber ?? orderNumber(order.seq))
    .replaceAll('{total}', num(order.total))
    .replaceAll('{tracking}', tracking ?? '-')
    .replaceAll('{carrier}', order.shipment?.carrier.name ?? '');

  return (
    <li className="overflow-hidden rounded-card bg-surface shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-[16px] font-semibold text-ink">{order.customerName}</span>
            <span className="num text-sm text-muted">{orderNumber(order.seq)}</span>
            {order.externalNumber && order.source === 'WOOCOMMERCE' && <span className="num text-sm text-muted">موقع #{order.externalNumber}</span>}
            {['NEW', 'SHIPPED', 'DELIVERED', 'CLOSED'].includes(order.status) && <Badge>{statusLabels[order.status]}</Badge>}
            {order.status === 'PREPARING' && <Badge tone="denim">{statusLabels.PREPARING}</Badge>}
            {order.status === 'PARTIALLY_RETURNED' && <Badge tone="warn">{statusLabels.PARTIALLY_RETURNED}</Badge>}
            {(order.status === 'RETURNED' || order.status === 'CANCELLED') && <Badge tone="alert">{statusLabels[order.status]}</Badge>}
            {order.exchangeOfId && <Badge tone="denim">طلب استبدال</Badge>}
            {order.refunds.length > 0 && (
              <span className="text-sm text-muted">
                اترد <span className="num text-ink">{egp(order.refunds.reduce((total, entry) => total + Number(entry.amount), 0))}</span>
              </span>
            )}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <a href={`tel:${order.phone}`} className="num inline-flex items-center gap-1 hover:text-denim">
              <Phone className="size-3.5" aria-hidden />
              {order.phone}
            </a>
            {message && (
              <a href={whatsappLink(order.phone, message)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-ok hover:underline">
                <MessageCircle className="size-3.5" aria-hidden />
                {order.status === 'SHIPPED' ? 'ابعتله رقم التتبع' : 'راسله واتساب'}
              </a>
            )}
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden />
              {[order.city, order.address].filter(Boolean).join('، ')}
            </span>
          </p>
        </div>
        {inWindow ? (
          <ReturnWindow order={order} />
        ) : (
          <div className="text-end">
            <p className="num text-lg font-semibold">{egp(order.total)}</p>
            <p className="text-sm text-muted">{order.prepaid ? 'مدفوع أونلاين' : 'الدفع عند الاستلام'}</p>
          </div>
        )}
      </div>

      {(order.couponCode || !!order.pointsRedeemed || !!order.pointsEarned || order.exchangeOfId) && (
        <div className="mt-3 flex flex-wrap gap-2 px-6 text-sm">
          {order.couponCode && <Badge tone="denim">{order.couponCode} · خصم {egp(order.couponDiscount ?? 0)}</Badge>}
          {!!order.pointsRedeemed && <Badge>{num(order.pointsRedeemed)} نقطة عند الشراء · {egp(order.pointsDiscount ?? 0)}</Badge>}
          {!!order.pointsEarned && <Badge tone="ok">اتضاف {num(order.pointsEarned)} نقطة</Badge>}
          {order.exchangeOfId && <Badge tone="denim">طلب بديل · رصيد {egp(order.exchangeCredit)}</Badge>}
        </div>
      )}
      <ul className="mt-3 flex flex-wrap gap-2 px-6">
        {order.items.map((item) => {
          const back = item.returnedQty >= item.quantity;
          return (
            <li key={item.id} className={cx('flex items-center gap-2 rounded-tag border border-line px-2.5 py-1 text-[13.5px] text-body', back && 'bg-subtle text-muted line-through')}>
              <span>{item.name}</span>
              <span className="text-muted">{item.color}</span>
              <span className="num rounded-md bg-subtle px-1.5 py-px text-xs font-medium text-body ring-1 ring-line ring-inset">{item.size}</span>
              {item.quantity > 1 && <span className="num text-muted">× {item.quantity}</span>}
              {item.returnedQty > 0 && !back && <span className="text-warn no-underline">رجع {item.returnedQty}</span>}
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-subtle px-6 py-3">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          {order.shipment ? (
            <>
              <span className="font-medium text-ink">{order.shipment.carrier.name}</span>
              {tracking &&
                (trackingUrl ? (
                  <a href={trackingUrl} target="_blank" rel="noreferrer" dir="ltr" className="num inline-flex items-center gap-1 text-denim hover:underline">
                    {tracking}
                    <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                ) : (
                  <span dir="ltr" className="num rounded-tag bg-canvas px-2 py-0.5 text-ink">{tracking}</span>
                ))}
              {inWindow && <span className="num">{egp(order.total)}</span>}
            </>
          ) : (
            <span>اتطلب {formatDate(order.createdAt)}</span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {simulated && <DemoWaybill order={order}/>}
          {order.status === 'NEW' && (
            <Button size="sm" variant="quiet" busy={busy} onClick={() => act('prepare', 'الطلب بيتجهّز')}>
              ابدأ التجهيز
            </Button>
          )}
          {(order.status === 'NEW' || order.status === 'PREPARING') && (
            <>
              <Button size="sm" variant="danger" busy={busy} onClick={() => window.confirm('تلغي الطلب وترجّع قطعه للمخزون؟') && act('cancel', 'اتلغى الطلب ورجعت القطع للمخزون')}>
                إلغاء الطلب
              </Button>
              <Button size="sm" variant="primary" onClick={onShip}>
                سلّم لشركة الشحن
              </Button>
            </>
          )}
          {order.status === 'SHIPPED' && (
            <>
              <Button size="sm" variant="danger" onClick={onReturn}>
                رجع من غير استلام
              </Button>
              <Button size="sm" variant="primary" busy={busy} onClick={() => act('deliver', 'اتسلّم — بدأت فترة المرتجع')}>
                اتسلّم للعميل
              </Button>
            </>
          )}
          {inWindow && (
            <>
              <Button size="sm" busy={busy} onClick={() => window.confirm('تقفل الطلب نهائيًا قبل ما فترة المرتجع تخلص؟') && act('close', 'اتقفل الطلب')}>
                إغلاق نهائي
              </Button>
              <Button size="sm" variant="primary" onClick={onReturn}>
                استلام مرتجع
              </Button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function ShipModal({ order, onClose, onDone }: { order: OnlineOrder; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const { data: carriers } = useSWR<Carrier[]>('/carriers', fetcher);
  const active = carriers?.filter((carrier) => carrier.active) ?? [];
  const [carrierId, setCarrierId] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [fee, setFee] = useState('');
  const selected = active.find((carrier) => carrier.id === carrierId) ?? active[0];

  const generate = selected?.demoShipping && !trackingNumber.trim();
  async function ship() {
    if (!selected) return;
    const done = await run(
      () =>
        api(`/orders/${order.id}/ship`, {
          body: { carrierId: selected.id, trackingNumber: trackingNumber.trim() || undefined, fee: fee === '' ? undefined : Number(fee) },
        }),
      generate ? `اتعملت بوليصة تجريبية لـ ${selected.name}` : `اتسلّم الطلب لـ ${selected.name}`,
    );
    if (done) onDone();
  }

  return (
    <Modal
      title={`شحن طلب ${order.customerName}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!selected} onClick={ship}>
            {generate ? 'إنشاء بوليصة تجريبية' : 'سلّم لشركة الشحن'}
          </Button>
        </>
      }
    >
      {!carriers ? (
        <Loading />
      ) : active.length === 0 ? (
        <Empty title="مفيش شركة شحن مفعّلة" hint="ضيف شركة شحن أو فعّل واحدة من صفحة شركات الشحن." />
      ) : (
        <div className="space-y-4">
          <Field label="شركة الشحن">
            <Select value={selected?.id} onChange={(event) => setCarrierId(event.target.value)}>
              {active.map((carrier) => (
                <option key={carrier.id} value={carrier.id}>
                  {carrier.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="رقم التتبع (البوليصة)" hint={selected?.demoShipping ? "سيبه فاضي لإنشاء رقم تجريبي تلقائيًا، أو اكتب رقم البوليصة يدويًا." : "اكتبه من بوليصة الشركة."}>
            <Input dir="ltr" value={trackingNumber} onChange={(event) => setTrackingNumber(event.target.value)} />
          </Field>
          {selected?.demoShipping && <p className="rounded-tag bg-warn-soft px-3 py-2 text-sm text-ink">محاكاة محلية فقط. الطلب هينتقل إلى «مع شركة الشحن» من غير حجز أو إرسال بيانات للشركة.</p>}
          <Field label="تكلفة الشحن عليك" hint="سيبها فاضية ياخد سعر المحافظة من جدول الأسعار، ولو مش موجود ياخد سعر الشركة.">
            <Input type="number" min={0} dir="ltr" placeholder="حسب جدول الأسعار" value={fee} onChange={(event) => setFee(event.target.value)} />
          </Field>
          <p className="rounded-tag bg-canvas px-3 py-2 text-sm">
            {order.prepaid ? 'الطلب مدفوع أونلاين — مفيش تحصيل.' : <>المطلوب تحصيله من العميل: <span className="num font-semibold">{egp(order.total)}</span></>}
          </p>
        </div>
      )}
    </Modal>
  );
}

function ReturnModal({ order, onClose, onDone }: { order: OnlineOrder; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const returnable = order.items.filter((item) => item.quantity > item.returnedQty);
  const [quantities, setQuantities] = useState<Record<string, number>>(
    Object.fromEntries(returnable.map((item) => [item.id, order.status === 'SHIPPED' ? item.quantity - item.returnedQty : 0])),
  );
  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
  const pieces = items.reduce((total, item) => total + item.quantity, 0);
  const value = items.reduce((total, entry) => {
    const item = order.items.find(line => line.id === entry.itemId)!;
    const extra = Math.min(entry.quantity, Math.max(0, (item.extraCents ?? 0) - item.returnedQty));
    return total + entry.quantity * Math.round(Number(item.unitPrice) * 100) + extra;
  }, 0) / 100;
  // A parcel refused at the door was never paid for, so by default nothing is handed back.
  const wasPaid = order.prepaid || order.status !== 'SHIPPED';
  const [refund, setRefund] = useState('');
  const [returnShipping, setReturnShipping] = useState('');
  const [reason, setReason] = useState('');
  const [exchanging, setExchanging] = useState(false);
  const refundAmount = refund === '' ? (wasPaid ? value : 0) : Number(refund);
  const returnShippingCost = Number(returnShipping) || 0;
  const carrierDue = order.deliveredAt ? carrierBalance(order.shipment) : 0;
  const payment = useOnlinePayment(refundAmount + returnShippingCost, carrierDue);

  async function confirm() {
    const done = await run(() => api(`/orders/${order.id}/return`, { body: { items, refundAmount, returnShippingCost, payment: payment.payment, reason: reason || undefined } }), 'رجعت القطع للمخزون');
    if (done) onDone();
  }

  if (exchanging) {
    return (
      <ExchangeModal
        online
        credit={wasPaid ? value : 0}
        carrierDue={carrierDue} returnCost={returnShippingCost}
        submit={(newItems, _method, shippingFee, _refundMethod, exchangePayment) => api(`/orders/${order.id}/exchange`, { body: { returns: items, items: newItems, shippingFee, returnShippingCost, payment: exchangePayment } })}
        onClose={() => setExchanging(false)}
        onDone={onDone}
      />
    );
  }

  return (
    <Modal
      title={`مرتجع من ${order.customerName}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button disabled={pieces === 0} onClick={() => setExchanging(true)}>
            استبدال بقطعة تانية
          </Button>
          <Button variant="primary" busy={busy} disabled={pieces === 0 || refundAmount < 0 || returnShippingCost < 0 || refundAmount > value || payment.missing} onClick={confirm}>
            {pieces === 0 ? 'رجّع للمخزون' : `رجّع ${pieces} للمخزون`}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-muted">حدّد القطع اللي رجعت فعلاً. هترجع للمخزون وتتحدّث على الموقع فورًا.</p>
      <ul className="divide-y divide-line">
        {returnable.map((item) => {
          const max = item.quantity - item.returnedQty;
          const value = quantities[item.id] ?? 0;
          return (
            <li key={item.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.name}</p>
                <p className="text-sm text-muted">
                  {item.color} / <span className="num">{item.size}</span>
                </p>
              </div>
              {max === 1 ? (
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={value === 1} onChange={(event) => setQuantities({ ...quantities, [item.id]: event.target.checked ? 1 : 0 })} className="size-5 accent-denim" />
                  رجعت
                </label>
              ) : (
                <label className="flex items-center gap-2 text-sm text-muted">
                  رجع
                  <Input
                    type="number"
                    min={0}
                    max={max}
                    dir="ltr"
                    value={value}
                    onChange={(event) => setQuantities({ ...quantities, [item.id]: Math.min(max, Math.max(0, Number(event.target.value) || 0)) })}
                    className="w-16 text-center"
                  />
                  من <span className="num">{max}</span>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      {pieces > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4">
          <Field label="المبلغ المردود للعميل" hint={wasPaid ? `قيمة القطع: ${egp(value)}` : 'الطرد متدفعش، فمفيش فلوس تترد.'}>
            <Input type="number" min={0} max={value} dir="ltr" placeholder={String(wasPaid ? value : 0)} value={refund} onChange={(event) => setRefund(event.target.value)} />
          </Field>
          <Field label="سبب المرتجع">
            <Select value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">اختار السبب</option>
              {['المقاس غير مناسب', 'عيب في القطعة', 'اللون مختلف عن المطلوب', 'العميل غيّر رأيه', 'رفض الاستلام', 'سبب آخر'].map((entry) => (
                <option key={entry}>{entry}</option>
              ))}
            </Select>
          </Field>
          <Field label="تكلفة شحن المرتجع عليك">
            <Input type="number" min={0} dir="ltr" placeholder="0" value={returnShipping} onChange={(event) => setReturnShipping(event.target.value)} />
          </Field>
          <div className="col-span-2">{payment.fields}</div>
        </div>
      )}
    </Modal>
  );
}
