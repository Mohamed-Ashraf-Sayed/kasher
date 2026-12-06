'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { ArrowRight, CloudOff, Minus, Plus, Printer, ScanBarcode, Split, Store, Trash2, Truck } from 'lucide-react';
import { ApiError, api, fetcher } from '@/lib/api';
import { flushQueue, offlineQueue, type QueuedSale } from '@/lib/offline';
import { printReceipt, printerSettings } from '@/lib/printer';
import { cleanScan, isScanEnd, scannerSettings } from '@/lib/devices';
import { useScannerCapture } from '@/lib/use-scanner';
import { useUser } from '@/components/shell';
import { egp, num, paymentLabels, priceNow, saleNumber, orderNumber, formatDateTime, sum } from '@/lib/format';
import type { Customer, LoyaltySettings, OnlineOrder, PaymentMethod, Product, Sale, StoreSettings, Variant } from '@/lib/types';
import { Button, Empty, Field, Input, Loading, Modal, Select, Swatch, cx, useAction, useToast } from '@/components/ui';
import { VariantMatrix, matrixFromVariants } from '@/components/matrix';
import { ProductVisual } from '@/components/product-tile';
import { Receipt } from '@/components/receipt';
import { OpenShiftForm, type ShiftSummary } from '@/components/shift';

interface CartLine {
  variantId: string;
  name: string;
  sku: string;
  color: string;
  colorHex: string | null;
  size: string;
  unitPrice: number;
  quantity: number;
  available: number;
  /** Taken off each piece on this line. */
  unitDiscount: number;
}

type Mode = 'store' | 'online';

const methods: PaymentMethod[] = ['CASH', 'CARD', 'INSTAPAY', 'WALLET', 'CREDIT'];
const PARKED_KEY = 'vero.parked';

type Part = { method: PaymentMethod; amount: number };

/** An invoice set aside while its customer goes on looking; kept on this device. */
interface Parked {
  id: string;
  at: string;
  cart: CartLine[];
  buyer: { name: string; phone: string };
  discount: string;
  discountMode: 'amount' | 'percent';
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const CATALOGUE_KEY = 'vero.products';

export default function PosPage() {
  const notify = useToast();
  const user = useUser();
  const { busy, run } = useAction();
  const scanner = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [picking, setPicking] = useState<Product | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [mode, setMode] = useState<Mode>('store');
  const [discount, setDiscount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [paid, setPaid] = useState('');
  const [customer, setCustomer] = useState({ customerName: '', phone: '', address: '', city: '', shippingFee: '' });
  const [receipt, setReceipt] = useState<Sale | null>(null);
  // Below desktop width the invoice is a full-screen sheet opened from a bar at the bottom.
  const [cartOpen, setCartOpen] = useState(false);

  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [couponCode, setCouponCode] = useState('');
  const [coupon, setCoupon] = useState<{ code: string; amount: number } | null>(null);
  const [buyer, setBuyer] = useState({ name: '', phone: '' });
  const [extra, setExtra] = useState<'coupon' | 'buyer' | 'seller' | null>(null);
  const [charging, setCharging] = useState(false);
  /** The step after the order is rung up: who is buying. */
  const [asking, setAsking] = useState(false);
  const [queue, setQueue] = useState<QueuedSale[]>([]);
  const [discounting, setDiscounting] = useState<string | null>(null);
  /** Set when the invoice is paid more than one way. */
  const [split, setSplit] = useState<Part[] | null>(null);
  const [splitting, setSplitting] = useState(false);
  /** The buyer as the shop knows them: what they owe, their limit and their points. */
  const [known, setKnown] = useState<Customer | null>(null);
  const [redeem, setRedeem] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [parked, setParked] = useState<Parked[]>([]);
  const [showParked, setShowParked] = useState(false);
  const { data: loyalty } = useSWR<LoyaltySettings>('/settings/loyalty', fetcher);
  const { data: staff } = useSWR<{ id: string; name: string }[]>('/staff', fetcher);
  const { data: store } = useSWR<StoreSettings>('/settings/store', fetcher);
  const { data: shipping } = useSWR<{ governorates: string[]; rates: { governorate: string; carrierId: string | null; fee: number }[] }>('/shipping-rates', fetcher);
  // Last catalogue seen on this device, so the cashier can keep selling through an outage.
  const [cached, setCached] = useState<Product[] | undefined>(undefined);

  const { data: fresh, mutate } = useSWR<Product[]>('/products', fetcher, {
    onSuccess: (list) => {
      try {
        window.localStorage.setItem(CATALOGUE_KEY, JSON.stringify(list));
      } catch {}
    },
  });
  const products = fresh ?? cached;
  // Selling needs an open shift so the cash lands in a till count.
  const { data: shift, mutate: reloadShift } = useSWR<ShiftSummary | null>('/shifts/current', fetcher);
  const needsShift = mode === 'store' && shift === null;

  useEffect(() => scanner.current?.focus(), []);

  useEffect(() => {
    try {
      setCached(JSON.parse(window.localStorage.getItem(CATALOGUE_KEY) ?? 'null') ?? undefined);
    } catch {}
    setQueue(offlineQueue.read());
    try {
      setParked(JSON.parse(window.localStorage.getItem(PARKED_KEY) ?? '[]'));
    } catch {}
    // Send anything rung up offline: now, whenever the connection returns, and every 20 seconds.
    const flush = async () => {
      if (offlineQueue.read().every((entry) => entry.error)) return;
      const result = await flushQueue();
      setQueue(result.queue);
      if (result.sent > 0) {
        notify(`اتبعت ${result.sent} فاتورة كانت محفوظة على الجهاز`);
        mutate();
      }
    };
    flush();
    const timer = window.setInterval(flush, 20_000);
    window.addEventListener('online', flush);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', flush);
    };
  }, [mutate, notify]);

  const categories = useMemo(
    () => [...new Set((products ?? []).map((product) => product.category?.name).filter(Boolean))] as string[],
    [products],
  );

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (products ?? []).filter(
      (product) =>
        (!category || product.category?.name === category) &&
        (!term || product.name.toLowerCase().includes(term) || product.modelCode.toLowerCase().includes(term)),
    );
  }, [products, query, category]);

  function addVariant(product: Product, variant: Variant) {
    setCart((lines) => {
      const existing = lines.find((line) => line.variantId === variant.id);
      const wanted = (existing?.quantity ?? 0) + 1;
      if (wanted > variant.quantity) {
        notify(`المتاح من ${product.name} (${variant.color} / ${variant.size}) ${variant.quantity} بس`, 'error');
        return lines;
      }
      if (existing) return lines.map((line) => (line === existing ? { ...line, quantity: wanted } : line));
      return [
        ...lines,
        {
          variantId: variant.id,
          name: product.name,
          sku: variant.sku,
          color: variant.color,
          colorHex: variant.colorHex,
          size: variant.size,
          unitPrice: Number(variant.price ?? priceNow(product)),
          quantity: 1,
          available: variant.quantity,
          unitDiscount: 0,
        },
      ];
    });
  }

  /** Enter in the search box: an exact barcode or SKU goes straight to the cart. */
  function scan(raw = query) {
    const code = cleanScan(raw, scannerSettings()).toLowerCase();
    if (!code) return;
    for (const product of products ?? []) {
      const variant = product.variants.find((v) => v.sku.toLowerCase() === code || v.barcode?.toLowerCase() === code);
      if (variant) {
        addVariant(product, variant);
        setQuery('');
        return;
      }
    }
    if (raw !== query) notify('مفيش صنف بالكود ده', 'error');
    else if (visible.length === 1) setPicking(visible[0]);
    else if (visible.length === 0) notify('مفيش صنف بالكود ده', 'error');
  }

  // A scan made while the cursor is somewhere else on the screen still reaches the invoice.
  useScannerCapture((code) => scan(code), !asking);

  const changeQuantity = (variantId: string, delta: number) =>
    setCart((lines) =>
      lines.flatMap((line) => {
        if (line.variantId !== variantId) return [line];
        const quantity = line.quantity + delta;
        if (quantity <= 0) return [];
        if (quantity > line.available) {
          notify(`المتاح ${line.available} بس`, 'error');
          return [line];
        }
        return [{ ...line, quantity }];
      }),
    );

  const subtotal = sum(cart, (line) => (line.unitPrice - line.unitDiscount) * line.quantity);
  const typedDiscount = Number(discount) || 0;
  const discountValue =
    mode === 'store' ? Math.min(subtotal, Math.round((discountMode === 'percent' ? (subtotal * typedDiscount) / 100 : typedDiscount) * 100) / 100) : 0;
  const couponValue = mode === 'store' ? Math.min(coupon?.amount ?? 0, subtotal - discountValue) : 0;
  const shippingFee = mode === 'online' ? Number(customer.shippingFee) || 0 : 0;
  const redeemPoints = mode === 'store' && loyalty?.enabled && known ? Math.min(Math.floor(Number(redeem) || 0), known.points ?? 0) : 0;
  const pointsValue = Math.min(round2(redeemPoints * (loyalty?.pointValue ?? 0)), Math.max(0, subtotal - discountValue - couponValue));
  const total = round2(subtotal - discountValue - couponValue - pointsValue + shippingFee);
  const parts = mode === 'store' ? split : null;
  const cashPart = parts ? (parts.find((part) => part.method === 'CASH')?.amount ?? 0) : method === 'CASH' ? total : 0;
  const creditPart = mode !== 'store' ? 0 : parts ? (parts.find((part) => part.method === 'CREDIT')?.amount ?? 0) : method === 'CREDIT' ? total : 0;
  const paidValue = paid === '' ? cashPart : Number(paid);
  const change = cashPart > 0 ? round2(paidValue - cashPart) : 0;
  const pieces = sum(cart, (line) => line.quantity);

  // A coupon's value depends on the invoice total, so it is re-checked whenever the cart changes.
  const appliedCode = coupon?.code;
  useEffect(() => {
    if (!appliedCode) return;
    if (subtotal === 0) return setCoupon(null);
    let current = true;
    api<{ code: string; amount: number }>('/coupons/check', { body: { code: appliedCode, subtotal } })
      .then((checked) => current && setCoupon(checked))
      .catch(() => current && setCoupon(null));
    return () => {
      current = false;
    };
  }, [appliedCode, subtotal]);

  async function applyCoupon() {
    try {
      setCoupon(await api('/coupons/check', { body: { code: couponCode, subtotal } }));
      setCouponCode('');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'الكوبون مش شغال', 'error');
    }
  }

  // A split is for one exact total: any change to the invoice drops it.
  useEffect(() => setSplit(null), [total]);

  /** Known customer? Fill the name in from the phone number, and keep their account at hand. */
  async function findBuyer() {
    if (buyer.phone.trim().length < 8) return setKnown(null);
    const found = await api<Customer | null>(`/customers/lookup?phone=${encodeURIComponent(buyer.phone)}`).catch(() => null);
    setKnown(found);
    if (!found) setRedeem('');
    if (found && !buyer.name) setBuyer({ name: found.name, phone: found.phone });
  }

  const saveParked = (list: Parked[]) => {
    setParked(list);
    try {
      window.localStorage.setItem(PARKED_KEY, JSON.stringify(list));
    } catch {}
  };

  /** Set this invoice aside and start a clean one; the pieces stay on the shelf until it is charged. */
  function park() {
    if (cart.length === 0) return;
    saveParked([{ id: crypto.randomUUID(), at: new Date().toISOString(), cart, buyer, discount, discountMode }, ...parked]);
    notify('الفاتورة فضلت مفتوحة — ترجعلها من فوق الفاتورة');
    reset();
  }

  function resume(entry: Parked) {
    if (cart.length > 0) saveParked([{ id: crypto.randomUUID(), at: new Date().toISOString(), cart, buyer, discount, discountMode }, ...parked.filter((other) => other.id !== entry.id)]);
    else saveParked(parked.filter((other) => other.id !== entry.id));
    // Stock may have moved while it waited: never bring back more than the shelf has now.
    const stock = new Map((products ?? []).flatMap((product) => product.variants.map((variant) => [variant.id, variant.quantity] as const)));
    const lines = entry.cart.flatMap((line) => {
      const available = stock.get(line.variantId) ?? line.available;
      return available > 0 ? [{ ...line, available, quantity: Math.min(line.quantity, available) }] : [];
    });
    if (lines.length < entry.cart.length || lines.some((line, index) => line.quantity < entry.cart[index]?.quantity)) notify('في قطع من الفاتورة دي اتباعت — راجع الكميات', 'error');
    setMode('store');
    setCart(lines);
    setBuyer(entry.buyer);
    setKnown(null);
    setDiscount(entry.discount);
    setDiscountMode(entry.discountMode);
    setShowParked(false);
  }

  function reset() {
    setCart([]);
    setCoupon(null);
    setBuyer({ name: '', phone: '' });
    setExtra(null);
    setDiscount('');
    setPaid('');
    setSplit(null);
    setKnown(null);
    setRedeem('');
    setSellerId('');
    setMethod('CASH');
    setCustomer({ customerName: '', phone: '', address: '', city: '', shippingFee: '' });
    setCartOpen(false);
    mutate();
    scanner.current?.focus();
  }

  async function checkout(who = buyer) {
    const items = cart.map((line) => ({ variantId: line.variantId, quantity: line.quantity, unitDiscount: mode === 'store' && line.unitDiscount > 0 ? line.unitDiscount : undefined }));
    if (mode === 'online') {
      const order = await run(() =>
        api<OnlineOrder>('/orders', {
          body: { ...customer, shippingFee, items, city: customer.city || undefined },
        }),
      );
      if (order) {
        notify(`اتسجّل طلب الشحن ${orderNumber(order.seq)}`);
        reset();
      }
      return;
    }
    const body = {
      items,
      discount: discountValue,
      couponCode: coupon?.code,
      paymentMethod: parts ? parts[0].method : method,
      payments: parts ?? undefined,
      paid: parts ? paidValue : method === 'CASH' ? paidValue : total,
      sellerId: sellerId || undefined,
      redeemPoints: redeemPoints > 0 ? redeemPoints : undefined,
      customerName: who.name.trim() || undefined,
      customerPhone: who.phone.trim() || undefined,
      // Lets the server recognise this sale if it has to be sent again after an outage.
      clientRef: crypto.randomUUID(),
    };
    /** Straight to the thermal printer when one is set up on this device; the drawer opens for cash. */
    const printNow = (sale: Sale) => {
      const printer = printerSettings();
      if (!printer.enabled || !printer.autoPrint) return;
      printReceipt(sale, store, printer.openDrawer && sale.paymentMethod === 'CASH').catch((failure) =>
        notify(failure instanceof Error ? failure.message : 'الطابعة مش بترد', 'error'),
      );
    };
    setCharging(true);
    try {
      const sale = await api<Sale>('/sales', { body });
      setReceipt(sale);
      printNow(sale);
      reset();
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) {
        offlineQueue.add({ clientRef: body.clientRef, body, total, queuedAt: new Date().toISOString() });
        setQueue(offlineQueue.read());
        notify('السيرفر مش بيرد — الفاتورة اتحفظت على الجهاز وهتتبعت لوحدها');
        // The customer still gets a receipt: same lines, no number until the server has it.
        const provisional: Sale = {
          id: body.clientRef,
          seq: 0,
          subtotal: String(subtotal),
          discount: String(discountValue + couponValue),
          total: String(total),
          vat: String(Math.round(((total * (store?.vatPercent ?? 0)) / (100 + (store?.vatPercent ?? 0))) * 100) / 100),
          paid: String(body.paid),
          paymentMethod: parts ? parts[0].method : method,
          payments: (parts ?? [{ method, amount: total }]).map((part) => ({ method: part.method, amount: String(part.amount) })),
          couponCode: coupon?.code ?? null,
          exchangeCredit: '0',
          exchangeOfId: null,
          customerName: who.name.trim() || null,
          customerPhone: who.phone.trim() || null,
          createdAt: new Date().toISOString(),
          cashier: { name: user.name },
          items: cart.map((line) => ({
            id: line.variantId,
            name: line.name,
            sku: line.sku,
            color: line.color,
            size: line.size,
            unitPrice: String(line.unitPrice - line.unitDiscount),
            listPrice: line.unitDiscount > 0 ? String(line.unitPrice) : null,
            quantity: line.quantity,
            returnedQty: 0,
          })),
        };
        setReceipt(provisional);
        printNow(provisional);
        // Take the pieces off this device's copy of the stock so they are not sold twice while offline.
        const sold = new Map(cart.map((line) => [line.variantId, line.quantity]));
        const adjusted = (products ?? []).map((product) => ({
          ...product,
          variants: product.variants.map((variant) => (sold.has(variant.id) ? { ...variant, quantity: variant.quantity - sold.get(variant.id)! } : variant)),
        }));
        setCached(adjusted);
        try {
          window.localStorage.setItem(CATALOGUE_KEY, JSON.stringify(adjusted));
        } catch {}
        mutate(adjusted, { revalidate: false });
        setCart([]);
        setCoupon(null);
        setBuyer({ name: '', phone: '' });
        setDiscount('');
        setPaid('');
        setSplit(null);
        setKnown(null);
        setRedeem('');
        setCartOpen(false);
        scanner.current?.focus();
      } else {
        notify(error instanceof Error ? error.message : 'حصل خطأ غير متوقع', 'error');
      }
    } finally {
      setCharging(false);
    }
  }

  const canCheckout =
    cart.length > 0 &&
    (mode === 'store'
      ? change >= 0
      : customer.customerName.trim().length > 1 && customer.phone.trim().length >= 8 && customer.address.trim().length > 2);

  return (
    <div className="flex flex-col gap-4 xl:h-[calc(100dvh-6rem)] xl:flex-row">
      <section className="flex min-w-0 flex-1 flex-col px-4 pt-2 lg:px-0 xl:overflow-hidden">
        <div className="relative">
          <ScanBarcode className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <input
            ref={scanner}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // A scanner set to end with Tab must not carry the cursor out of the box.
              if (!isScanEnd(event.key, scannerSettings()) || (event.key === 'Tab' && !query.trim())) return;
              event.preventDefault();
              scan();
            }}
            aria-label="امسح الباركود أو ابحث عن موديل"
            placeholder="امسح الباركود، أو اكتب اسم الموديل أو كوده"
            className="h-12 w-full rounded-[10px] border border-line-strong bg-surface ps-12 pe-4 text-base shadow-xs placeholder:text-faint focus:border-denim focus:outline-none focus:ring-4 focus:ring-denim/10"
          />
        </div>

        {queue.length > 0 && (
          <div className="mt-3 rounded-tag border border-warn/40 bg-warn-soft px-4 py-2.5 text-sm text-warn" role="status">
            <p className="flex items-center gap-2 font-medium">
              <CloudOff className="size-4" aria-hidden />
              {num(queue.length)} فاتورة محفوظة على الجهاز ومستنية تتبعت للسيرفر
            </p>
            {queue.filter((entry) => entry.error).map((entry) => (
              <p key={entry.clientRef} className="mt-1.5 flex flex-wrap items-center gap-2 text-selvedge">
                فاتورة بـ <span className="num">{egp(entry.total)}</span> اترفضت: {entry.error}
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    if (!window.confirm('تمسح الفاتورة دي من الجهاز؟ لازم تتسجّل يدوي بعد كده.')) return;
                    offlineQueue.remove(entry.clientRef);
                    setQueue(offlineQueue.read());
                  }}
                >
                  امسحها
                </button>
              </p>
            ))}
          </div>
        )}

        {categories.length > 0 && (
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="الأقسام">
            {['', ...categories].map((name) => (
              <button
                key={name || 'all'}
                type="button"
                aria-pressed={category === name}
                onClick={() => setCategory(name)}
                className={cx(
                  'h-8 shrink-0 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                  category === name ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-body hover:border-line-strong hover:text-ink',
                )}
              >
                {name || 'كل الأقسام'}
              </button>
            ))}
          </div>
        )}

        <div className={cx('mt-4 flex-1 xl:overflow-y-auto xl:pb-0', cart.length > 0 && 'pb-16')}>
          {!products ? (
            <Loading />
          ) : visible.length === 0 ? (
            <Empty title="مفيش موديل بالاسم ده" hint="جرّب كود الموديل، أو امسح الباركود اللي على التيكت." />
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-4">
              {visible.map((product) => {
                const stock = sum(product.variants, (variant) => variant.quantity);
                return (
                  <li key={product.id}>
                    <button
                      type="button"
                      disabled={stock === 0}
                      onClick={() => setPicking(product)}
                      className="group block w-full overflow-hidden rounded-card border border-line bg-surface text-start shadow-xs transition-[border-color,box-shadow] hover:border-denim hover:shadow-card disabled:opacity-55"
                    >
                      <ProductVisual product={product} className="h-20 w-full" />
                      <div className="p-3">
                        <p className="num text-xs text-muted">{product.modelCode}</p>
                        <p className="mt-0.5 truncate text-sm font-semibold text-ink">{product.name}</p>
                        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
                          <span className="num text-[15px] font-semibold whitespace-nowrap text-ink">
                            {egp(priceNow(product))}
                            {product.salePrice && <s className="ms-1.5 text-sm font-normal text-muted">{num(product.price)}</s>}
                          </span>
                          <span className={cx('text-xs whitespace-nowrap', stock === 0 ? 'font-medium text-selvedge' : 'text-muted')}>
                            {stock === 0 ? 'خلص' : `${num(stock)} قطعة`}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {cart.length > 0 && !cartOpen && (
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="animate-rise fixed inset-x-3 bottom-[4.75rem] z-10 flex h-13 items-center justify-between rounded-tag bg-denim px-5 font-display text-lg text-white shadow-lift lg:start-[18.5rem] lg:bottom-4 xl:hidden"
        >
          <span>الفاتورة — {num(pieces)} قطعة</span>
          <span className="num">{egp(total)}</span>
        </button>
      )}

      <aside
        className={cx(
          'w-full shrink-0 flex-col bg-surface xl:static xl:z-auto xl:flex xl:w-[400px] xl:overflow-hidden xl:rounded-card xl:shadow-xs',
          cartOpen ? 'animate-rise fixed inset-0 z-30 flex' : 'hidden',
        )}
        aria-label="الفاتورة"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5 xl:hidden">
          <h2 className="text-lg font-semibold">الفاتورة</h2>
          <Button size="sm" onClick={() => setCartOpen(false)}>
            <ArrowRight className="size-4" aria-hidden />
            كمّل اختيار
          </Button>
        </div>
        {/* Several invoices open at once: start a new one without closing this one, and jump between them. */}
        <div className="mx-3 mt-3 flex items-center gap-2">
          <Button size="sm" className="shrink-0" disabled={cart.length === 0 || mode !== 'store'} onClick={park}>
            <Plus className="size-4" aria-hidden />
            فاتورة جديدة
          </Button>
          <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto" role="list" aria-label="الفواتير المفتوحة">
            {parked.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                role="listitem"
                onClick={() => resume(entry)}
                title={entry.cart.map((line) => line.name).join('، ')}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] bg-denim-soft px-2.5 text-[13px] font-medium text-denim transition-colors hover:bg-denim hover:text-white"
              >
                <span className="max-w-24 truncate">{entry.buyer.name || `فاتورة ${num(parked.length - index)}`}</span>
                <span className="num text-[11.5px] opacity-80">{num(sum(entry.cart, (line) => (line.unitPrice - line.unitDiscount) * line.quantity))}</span>
              </button>
            ))}
          </div>
          {parked.length > 0 && (
            <Button size="sm" variant="quiet" className="shrink-0" aria-label="كل الفواتير المفتوحة" onClick={() => setShowParked(true)}>
              <span className="num rounded-full bg-denim px-1.5 text-[11px] leading-5 text-white">{parked.length}</span>
            </Button>
          )}
        </div>
        <div className="m-3 grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1" role="group" aria-label="نوع العملية">
          {([
            ['store', 'بيع في المحل', Store],
            ['online', 'طلب شحن', Truck],
          ] as const).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={cx(
                'flex h-8 items-center justify-center gap-2 rounded-tag text-[13px] font-medium transition-colors',
                mode === value ? 'bg-ink text-white' : 'text-body hover:bg-hover',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto">
          {cart.length === 0 ? (
            <Empty title="الفاتورة فاضية" hint="امسح باركود أول قطعة، أو اختار الموديل ومقاسه من القايمة." />
          ) : (
            <ul className="divide-y divide-line">
              {cart.map((line) => (
                <li key={line.variantId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{line.name}</p>
                    <p className="flex items-center gap-1.5 text-sm text-muted">
                      <Swatch hex={line.colorHex} size={11} />
                      {line.color}
                      <span className="num rounded-md bg-subtle px-1.5 py-px text-xs font-medium text-body ring-1 ring-line ring-inset">{line.size}</span>
                    </p>
                  </div>
                  <div className="flex items-center rounded-tag border border-line">
                    <button type="button" onClick={() => changeQuantity(line.variantId, -1)} aria-label={line.quantity === 1 ? 'شيل من الفاتورة' : 'قلّل الكمية'} className="flex size-8 items-center justify-center text-muted hover:text-selvedge">
                      {line.quantity === 1 ? <Trash2 className="size-4" /> : <Minus className="size-4" />}
                    </button>
                    <span className="num w-7 text-center font-semibold">{line.quantity}</span>
                    <button type="button" onClick={() => changeQuantity(line.variantId, 1)} aria-label="زوّد الكمية" className="flex size-8 items-center justify-center text-muted hover:text-denim">
                      <Plus className="size-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={mode !== 'store'}
                    onClick={() => setDiscounting(discounting === line.variantId ? null : line.variantId)}
                    aria-expanded={discounting === line.variantId}
                    aria-label={`سعر ${line.name} — دوس عشان تعمل خصم على القطعة`}
                    className="num w-20 rounded-tag py-1 text-end font-semibold enabled:hover:bg-denim-soft"
                  >
                    {num((line.unitPrice - (mode === 'store' ? line.unitDiscount : 0)) * line.quantity)}
                    {mode === 'store' && line.unitDiscount > 0 && <s className="block text-xs font-normal text-muted">{num(line.unitPrice * line.quantity)}</s>}
                  </button>
                  {mode === 'store' && discounting === line.variantId && (
                    <label className="flex basis-full items-center justify-end gap-2 text-sm text-muted">
                      خصم على القطعة الواحدة
                      <input
                        type="number"
                        min={0}
                        max={line.unitPrice}
                        dir="ltr"
                        autoFocus
                        placeholder="0"
                        value={line.unitDiscount || ''}
                        onChange={(event) => {
                          const unitDiscount = Math.min(line.unitPrice, Math.max(0, Number(event.target.value) || 0));
                          setCart((lines) => lines.map((other) => (other.variantId === line.variantId ? { ...other, unitDiscount } : other)));
                        }}
                        onKeyDown={(event) => event.key === 'Enter' && setDiscounting(null)}
                        className="num h-9 w-24 rounded-tag border border-line bg-surface px-2 text-center text-ink focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
                      />
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}

          {mode === 'online' && cart.length > 0 && (
            <div className="space-y-3 border-t border-line p-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="اسم العميل">
                  <Input value={customer.customerName} onChange={(event) => setCustomer({ ...customer, customerName: event.target.value })} />
                </Field>
                <Field label="الموبايل">
                  <Input dir="ltr" inputMode="tel" value={customer.phone} onChange={(event) => setCustomer({ ...customer, phone: event.target.value })} />
                </Field>
              </div>
              <Field label="العنوان">
                <Input value={customer.address} onChange={(event) => setCustomer({ ...customer, address: event.target.value })} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="المحافظة">
                  <Select
                    value={customer.city}
                    onChange={(event) => {
                      // The delivery price for the customer comes from the table on the shipping page.
                      const rate = shipping?.rates.find((entry) => entry.carrierId === null && entry.governorate === event.target.value);
                      setCustomer({ ...customer, city: event.target.value, shippingFee: rate ? String(rate.fee) : customer.shippingFee });
                    }}
                  >
                    <option value="">اختار</option>
                    {shipping?.governorates.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="مصاريف الشحن">
                  <Input type="number" min={0} dir="ltr" value={customer.shippingFee} onChange={(event) => setCustomer({ ...customer, shippingFee: event.target.value })} />
                </Field>
              </div>
            </div>
          )}
        </div>

        {needsShift ? (
          <div className="border-t border-line bg-canvas/50 p-4">
            <OpenShiftForm compact onOpened={() => reloadShift()} />
          </div>
        ) : (
        <div className="border-t border-line bg-subtle p-4">
          {mode === 'store' && (
            <>
              <div className="mb-3 flex gap-1" role="group" aria-label="طريقة الدفع">
                {methods.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={!split && method === value}
                    onClick={() => {
                      setSplit(null);
                      setMethod(value);
                      // Selling on account needs to know who owes.
                      if (value === 'CREDIT' && buyer.phone.trim().length < 8) setExtra('buyer');
                    }}
                    className={cx(
                      'h-9 min-w-0 flex-1 rounded-tag border text-[13px] font-medium transition-colors',
                      !split && method === value ? 'border-denim bg-denim-soft text-denim' : 'border-line bg-surface text-muted hover:border-denim',
                    )}
                  >
                    {value === 'CREDIT' ? 'آجل' : paymentLabels[value]}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={Boolean(split)}
                  aria-label="الدفع بأكتر من طريقة"
                  title="الدفع بأكتر من طريقة"
                  disabled={total <= 0}
                  onClick={() => setSplitting(true)}
                  className={cx('flex h-9 w-10 shrink-0 items-center justify-center rounded-tag border transition-colors disabled:opacity-50', split ? 'border-denim bg-denim-soft text-denim' : 'border-line bg-surface text-muted hover:border-denim')}
                >
                  <Split className="size-4" aria-hidden />
                </button>
              </div>
              {split && (
                <p className="mb-3 rounded-tag bg-surface px-3 py-2 text-[13px] text-body">
                  {split.map((part) => `${paymentLabels[part.method]} ${num(part.amount)}`).join(' + ')}
                </p>
              )}
              {creditPart > 0 && (
                <p className={cx('mb-3 rounded-tag px-3 py-2 text-[13px]', buyer.phone.trim().length >= 8 ? 'bg-warn-soft text-warn' : 'bg-selvedge-soft text-selvedge')}>
                  {buyer.phone.trim().length < 8
                    ? 'الآجل محتاج موبايل العميل — اكتبه من «عميل».'
                    : `${num(creditPart)} ج.م هتتسجّل على حساب ${buyer.name || 'العميل'}${known?.balance ? ` (عليه دلوقتي ${num(known.balance)})` : ''}`}
                </p>
              )}
              <div className="mb-3 grid grid-cols-2 gap-3">
                <Field label="خصم">
                  <div className="flex">
                    <Input type="number" min={0} dir="ltr" placeholder="0" aria-label="خصم على الفاتورة" value={discount} onChange={(event) => setDiscount(event.target.value)} className="rounded-e-none" />
                    <button
                      type="button"
                      onClick={() => setDiscountMode(discountMode === 'amount' ? 'percent' : 'amount')}
                      aria-label={discountMode === 'amount' ? 'الخصم بالجنيه — دوس للتحويل لنسبة' : 'الخصم بالنسبة — دوس للتحويل لجنيه'}
                      className="num w-12 shrink-0 rounded-e-tag border border-s-0 border-line bg-surface text-sm font-medium text-denim hover:bg-denim-soft"
                    >
                      {discountMode === 'amount' ? 'ج.م' : '%'}
                    </button>
                  </div>
                </Field>
                {cashPart > 0 && (
                  <Field label="استلمت من العميل">
                    <Input type="number" min={0} dir="ltr" placeholder={String(cashPart)} value={paid} onChange={(event) => setPaid(event.target.value)} />
                  </Field>
                )}
              </div>
            </>
          )}

          {mode === 'store' && (
            <div className="mb-3">
              <div className="flex gap-1">
                {([
                  ['coupon', coupon ? `كوبون ${coupon.code}` : 'كوبون'],
                  ['buyer', buyer.phone ? buyer.name || buyer.phone : 'عميل'],
                  ['seller', sellerId ? (staff?.find((entry) => entry.id === sellerId)?.name ?? 'بائع') : 'بائع'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-expanded={extra === key}
                    onClick={() => setExtra(extra === key ? null : key)}
                    className={cx(
                      'h-8 max-w-[36%] truncate rounded-tag px-3 text-sm font-medium transition-colors',
                      (key === 'coupon' ? coupon : key === 'buyer' ? buyer.phone : sellerId) ? 'bg-denim-soft text-denim' : 'text-denim hover:bg-denim-soft',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {extra === 'coupon' &&
                (coupon ? (
                  <p className="mt-2 flex items-center justify-between rounded-tag bg-surface px-3 py-2 text-sm">
                    <span>
                      <span className="num font-medium">{coupon.code}</span> بيخصم <span className="num">{egp(coupon.amount)}</span>
                    </span>
                    <button type="button" className="text-selvedge hover:underline" onClick={() => setCoupon(null)}>
                      شيل الكوبون
                    </button>
                  </p>
                ) : (
                  <div className="mt-2 flex gap-2">
                    <Input dir="ltr" aria-label="كود الكوبون" placeholder="كود الكوبون" value={couponCode} onChange={(event) => setCouponCode(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && applyCoupon()} />
                    <Button disabled={couponCode.trim().length < 3 || cart.length === 0} onClick={applyCoupon}>
                      طبّق
                    </Button>
                  </div>
                ))}
              {extra === 'buyer' && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Input dir="ltr" inputMode="tel" aria-label="موبايل العميل" placeholder="موبايل العميل" value={buyer.phone} onChange={(event) => setBuyer({ ...buyer, phone: event.target.value })} onBlur={findBuyer} />
                  <Input aria-label="اسم العميل" placeholder="الاسم" value={buyer.name} onChange={(event) => setBuyer({ ...buyer, name: event.target.value })} />
                  {known && (
                    <p className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
                      {(known.balance ?? 0) > 0 && <span>عليه <span className="num font-medium text-selvedge">{egp(known.balance ?? 0)}</span></span>}
                      {(known.balance ?? 0) < 0 && <span>له رصيد <span className="num font-medium text-ok">{egp(-(known.balance ?? 0))}</span></span>}
                      {known.creditLimit != null && <span>حد الآجل <span className="num">{egp(known.creditLimit)}</span></span>}
                      {loyalty?.enabled && <span><span className="num font-medium text-ink">{num(known.points ?? 0)}</span> نقطة</span>}
                    </p>
                  )}
                  {known && loyalty?.enabled && (known.points ?? 0) >= loyalty.minRedeem && (
                    <label className="col-span-2 flex items-center gap-2 text-[13px] text-body">
                      يصرف نقاط
                      <Input type="number" min={0} max={known.points} dir="ltr" placeholder="0" aria-label="عدد النقاط اللي هتتصرف" className="h-9 w-24" value={redeem} onChange={(event) => setRedeem(event.target.value)} />
                      {pointsValue > 0 && <span className="num text-ok">− {egp(pointsValue)}</span>}
                    </label>
                  )}
                </div>
              )}
              {extra === 'seller' && (
                <div className="mt-2">
                  <Select aria-label="البائع اللي خدم العميل" value={sellerId} onChange={(event) => setSellerId(event.target.value)}>
                    <option value="">أنا ({user.name})</option>
                    {staff?.filter((entry) => entry.id !== user.id).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          )}

          <dl className="space-y-1 text-sm">
            <div className="flex justify-between text-muted">
              <dt>{num(pieces)} قطعة</dt>
              <dd className="num">{egp(subtotal)}</dd>
            </div>
            {discountValue > 0 && (
              <div className="flex justify-between text-muted">
                <dt>خصم</dt>
                <dd className="num">− {egp(discountValue)}</dd>
              </div>
            )}
            {couponValue > 0 && (
              <div className="flex justify-between text-muted">
                <dt>كوبون {coupon?.code}</dt>
                <dd className="num">− {egp(couponValue)}</dd>
              </div>
            )}
            {pointsValue > 0 && (
              <div className="flex justify-between text-muted">
                <dt>{num(redeemPoints)} نقطة</dt>
                <dd className="num">− {egp(pointsValue)}</dd>
              </div>
            )}
            {shippingFee > 0 && (
              <div className="flex justify-between text-muted">
                <dt>شحن</dt>
                <dd className="num">{egp(shippingFee)}</dd>
              </div>
            )}
            {mode === 'store' && cashPart > 0 && paid !== '' && change >= 0 && (
              <div className="flex justify-between font-medium text-ok">
                <dt>الباقي للعميل</dt>
                <dd className="num">{egp(change)}</dd>
              </div>
            )}
            {mode === 'store' && change < 0 && (
              <div className="flex justify-between font-medium text-selvedge">
                <dt>ناقص</dt>
                <dd className="num">{egp(-change)}</dd>
              </div>
            )}
          </dl>

          <Button variant="primary" size="lg" busy={busy || charging} disabled={!canCheckout} onClick={() => (mode === 'store' && buyer.phone.trim().length < 8 ? setAsking(true) : checkout())} className="mt-3 w-full justify-between">
            <span>{mode === 'store' ? 'تحصيل' : 'تسجيل طلب الشحن'}</span>
            <span className="num">{egp(total)}</span>
          </Button>
        </div>
        )}
      </aside>

      {picking && (
        <VariantPicker
          product={products?.find((product) => product.id === picking.id) ?? picking}
          inCart={cart}
          onPick={(variant) => addVariant(picking, variant)}
          onClose={() => {
            setPicking(null);
            scanner.current?.focus();
          }}
        />
      )}
      {asking && (
        <BuyerModal
          initial={buyer}
          total={total}
          required={creditPart > 0}
          onClose={() => setAsking(false)}
          onDone={(who) => {
            setAsking(false);
            setBuyer(who);
            checkout(who);
          }}
        />
      )}
      {receipt && <ReceiptModal sale={receipt} onClose={() => setReceipt(null)} />}
      {splitting && (
        <SplitModal
          total={total}
          initial={split}
          onClose={() => setSplitting(false)}
          onDone={(next) => {
            setSplit(next);
            setPaid('');
            setSplitting(false);
            if (next.some((part) => part.method === 'CREDIT') && buyer.phone.trim().length < 8) setExtra('buyer');
          }}
        />
      )}
      {showParked && (
        <Modal title="الفواتير المفتوحة" onClose={() => setShowParked(false)}>
          {parked.length === 0 ? (
            <Empty title="مفيش فواتير مفتوحة" />
          ) : (
            <ul className="divide-y divide-line">
              {parked.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink">{entry.buyer.name || entry.buyer.phone || entry.cart.map((line) => line.name).join('، ')}</p>
                    <p className="text-[13px] text-muted">
                      <span className="num">{num(sum(entry.cart, (line) => line.quantity))}</span> قطعة، <span className="num">{egp(sum(entry.cart, (line) => (line.unitPrice - line.unitDiscount) * line.quantity))}</span>، <span className="num">{formatDateTime(entry.at)}</span>
                    </p>
                  </div>
                  <Button size="sm" variant="quiet" aria-label="احذف الفاتورة المفتوحة" onClick={() => saveParked(parked.filter((other) => other.id !== entry.id))}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => resume(entry)}>
                    افتحها
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}

function VariantPicker({ product, inCart, onPick, onClose }: { product: Product; inCart: CartLine[]; onPick: (variant: Variant) => void; onClose: () => void }) {
  // Show what is still free after what is already in the cart.
  const remaining = product.variants.map((variant) => ({
    ...variant,
    quantity: variant.quantity - (inCart.find((line) => line.variantId === variant.id)?.quantity ?? 0),
  }));
  const matrix = matrixFromVariants(remaining);
  const picked = sum(inCart.filter((line) => product.variants.some((variant) => variant.id === line.variantId)), (line) => line.quantity);

  return (
    <Modal
      title={product.name}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="me-auto self-center text-muted">{picked > 0 ? `اتضاف ${num(picked)} للفاتورة` : 'دوس على المقاس عشان يتضاف'}</span>
          <Button variant="primary" onClick={onClose}>
            تمام
          </Button>
        </>
      }
    >
      <p className="mb-4 flex items-baseline gap-3">
        <span className="num text-sm text-muted">{product.modelCode}</span>
        <span className="num text-xl font-semibold">{egp(priceNow(product))}</span>
        {product.salePrice && <s className="num text-muted">{num(product.price)}</s>}
      </p>
      <VariantMatrix
        {...matrix}
        onPick={(color, size) => {
          const variant = product.variants.find((v) => v.color === color && v.size === size);
          if (variant) onPick(variant);
        }}
      />
    </Modal>
  );
}

/** Asked once the order is rung up: the buyer's mobile and name go on the invoice and into the customers list. */
function BuyerModal({
  initial,
  total,
  required,
  onClose,
  onDone,
}: {
  initial: { name: string; phone: string };
  total: number;
  /** An invoice with a part on account cannot go through without knowing whose account. */
  required: boolean;
  onClose: () => void;
  onDone: (who: { name: string; phone: string }) => void;
}) {
  const [phone, setPhone] = useState(initial.phone);
  const [name, setName] = useState(initial.name);
  const [found, setFound] = useState<Customer | null>(null);
  const digits = phone.trim();
  const ready = digits.length >= 8 && name.trim().length > 1;

  // A returning customer's name comes back from the number alone.
  useEffect(() => {
    if (digits.length < 10) return setFound(null);
    let current = true;
    api<Customer | null>(`/customers/lookup?phone=${encodeURIComponent(digits)}`)
      .then((customer) => {
        if (!current) return;
        setFound(customer);
        if (customer) setName((typed) => typed || customer.name);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [digits]);

  const submit = () => ready && onDone({ name: name.trim(), phone: digits });
  const onEnter = (event: React.KeyboardEvent) => event.key === 'Enter' && submit();

  return (
    <Modal
      title="بيانات العميل"
      onClose={onClose}
      footer={
        <>
          {!required && (
            <Button className="me-auto" onClick={() => onDone({ name: '', phone: '' })}>
              من غير بيانات
            </Button>
          )}
          <Button onClick={onClose}>رجوع</Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            حصّل <span className="num">{egp(total)}</span>
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="رقم الموبايل">
          <Input autoFocus dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^\d+]/g, ''))} onKeyDown={onEnter} />
        </Field>
        <Field label="اسم العميل">
          <Input value={name} onChange={(event) => setName(event.target.value)} onKeyDown={onEnter} />
        </Field>
        {found && <p className="text-[13px] text-muted">عميل مسجّل قبل كده{(found.balance ?? 0) > 0 && <> — عليه <span className="num font-medium text-selvedge">{egp(found.balance ?? 0)}</span></>}</p>}
        {required && <p className="text-[13px] text-muted">في جزء من الفاتورة على الحساب، فلازم بيانات العميل.</p>}
      </div>
    </Modal>
  );
}

export function ReceiptModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const change = Number(sale.paid) - Number(sale.total);
  const { data: store } = useSWR<StoreSettings>('/settings/store', fetcher);
  return (
    <Modal
      title={sale.seq ? 'اتحصّلت' : 'اتحفظت على الجهاز'}
      onClose={onClose}
      footer={
        <>
          <Button
            onClick={() => {
              // The thermal printer when this device has one, otherwise the browser's print dialog.
              if (printerSettings().enabled) printReceipt(sale, store, false).catch(() => window.print());
              else window.print();
            }}
          >
            <Printer className="size-4" aria-hidden />
            اطبع الفاتورة
          </Button>
          <Button variant="primary" onClick={onClose}>
            فاتورة جديدة
          </Button>
        </>
      }
    >
      {/* For the cashier only: the change to hand back. It is not part of the printed receipt. */}
      {change > 0 && (
        <p className="mx-auto mb-4 flex max-w-[340px] items-center justify-between rounded-tag bg-ok/10 px-4 py-3 text-[14px] text-ok">
          <span>
            ادفع للعميل باقي من <span className="num">{num(sale.paid)}</span>
          </span>
          <span className="num text-[18px] font-semibold">{egp(change)}</span>
        </p>
      )}
      <Receipt sale={sale} store={store} />
    </Modal>
  );
}

/** Settle one invoice several ways: type what each method carries; the amounts must add up to the total. */
function SplitModal({ total, initial, onClose, onDone }: { total: number; initial: Part[] | null; onClose: () => void; onDone: (parts: Part[]) => void }) {
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries((initial ?? []).map((part) => [part.method, String(part.amount)])));
  const value = (method: PaymentMethod) => Math.max(0, Number(amounts[method]) || 0);
  const entered = round2(sum(methods, value));
  const left = round2(total - entered);
  const parts = methods.map((method) => ({ method, amount: round2(value(method)) })).filter((part) => part.amount > 0);
  return (
    <Modal
      title="الدفع بأكتر من طريقة"
      onClose={onClose}
      footer={
        <>
          <span className={cx('me-auto self-center text-sm font-medium', left === 0 ? 'text-ok' : 'text-selvedge')}>
            {left === 0 ? 'المبلغ مظبوط' : left > 0 ? `لسه ${num(left)} ج.م` : `زيادة ${num(-left)} ج.م`}
          </span>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" disabled={left !== 0 || parts.length < 2} onClick={() => onDone(parts)}>
            تمام
          </Button>
        </>
      }
    >
      <p className="mb-4 rounded-tag bg-canvas px-3 py-2">
        إجمالي الفاتورة: <span className="num font-semibold">{egp(total)}</span>
      </p>
      <div className="space-y-3">
        {methods.map((method) => (
          <label key={method} className="flex items-center gap-3">
            <span className="w-24 shrink-0 text-body">{paymentLabels[method]}</span>
            <Input type="number" min={0} dir="ltr" placeholder="0" value={amounts[method] ?? ''} onChange={(event) => setAmounts({ ...amounts, [method]: event.target.value })} />
            <Button size="sm" variant="quiet" disabled={left <= 0} onClick={() => setAmounts({ ...amounts, [method]: String(round2(value(method) + left)) })}>
              الباقي هنا
            </Button>
          </label>
        ))}
      </div>
    </Modal>
  );
}
