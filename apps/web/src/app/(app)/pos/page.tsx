'use client';

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { kindOf, sectionOf } from '@/lib/categories';
import useSWR from 'swr';
import Link from 'next/link';
import { ArrowRight, Award, CloudOff, Delete, FilePlus2, LayoutDashboard, Layers, LogOut, Maximize2, Minimize2, Minus, Percent, Plus, RefreshCw, ScanBarcode, ShoppingBag, Split, Store, Trash2, Truck, Undo2, BadgeCheck, Ticket, UserRound } from 'lucide-react';
import { ApiError, api, appUrl, fetcher, session } from '@/lib/api';
import { QUEUE_EVENT, flushQueue, offlineQueue, type QueuedSale } from '@/lib/offline';
import { ReceiptPrintButton } from '@/components/receipt-print-button';
import { printReceipt, printerSettings } from '@/lib/printer';
import { cleanScan, isScanEnd, scannerSettings } from '@/lib/devices';
import { useScannerCapture } from '@/lib/use-scanner';
import { useUser } from '@/components/shell';
import { egp, num, paymentLabels, priceNow, saleNumber, orderNumber, formatDateTime, sum, newId } from '@/lib/format';
import type { Customer, LoyaltySettings, OnlineOrder, PaymentMethod, Product, Sale, StoreSettings, Variant } from '@/lib/types';
import { BrandMark, Wordmark, Button, Empty, Field, Input, Loading, Modal, Select, Swatch, cx, useAction, useToast } from '@/components/ui';
import { VariantMatrix, matrixFromVariants } from '@/components/matrix';
import { ProductVisual } from '@/components/product-tile';
import { Receipt } from '@/components/receipt';
import { SaleModal, ScannedInvoice, useInvoiceScan } from '@/components/sale-return';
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
  const [section, setSection] = useState('');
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
  const [extra, setExtra] = useState<'discount' | 'coupon' | 'buyer' | 'seller' | null>(null);
  const [charging, setCharging] = useState(false);
  /** The step after the order is rung up: how it is paid, and who is buying. */
  const [paying, setPaying] = useState(false);
  const [returning, setReturning] = useState(false);
  const [queue, setQueue] = useState<QueuedSale[]>([]);
  const [discounting, setDiscounting] = useState<string | null>(null);
  /** Set when the invoice is paid more than one way. */
  const [split, setSplit] = useState<Part[] | null>(null);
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
    // Another screen or tab may send or change the saved invoices; this list follows.
    const follow = () => setQueue(offlineQueue.read());
    window.addEventListener(QUEUE_EVENT, follow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', flush);
      window.removeEventListener(QUEUE_EVENT, follow);
    };
  }, [mutate, notify]);

  // Sections on the first row; the classifications of the chosen section on a second one.
  const sections = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const product of products ?? []) {
      if (!product.category) continue;
      const section = sectionOf(product);
      const kinds = map.get(section) ?? new Map<string, number>();
      kinds.set(kindOf(product), (kinds.get(kindOf(product)) ?? 0) + 1);
      map.set(section, kinds);
    }
    // `products` arrive newest first; the shop reads its sections in the order the codes were given.
    return [...map.entries()].reverse().map(([name, kinds]) => ({
      name,
      count: [...kinds.values()].reduce((sum, count) => sum + count, 0),
      kinds: [...kinds.entries()].reverse().filter(([kind]) => kind !== name).map(([kind, count]) => ({ name: kind, count })),
    }));
  }, [products]);
  const kinds = sections.find((entry) => entry.name === section)?.kinds ?? [];

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (products ?? []).filter(
      (product) =>
        (!section || sectionOf(product) === section) &&
        (!category || kindOf(product) === category) &&
        (!term || product.name.toLowerCase().includes(term) || product.modelCode.toLowerCase().includes(term)),
    ).sort((one, other) => one.modelCode.localeCompare(other.modelCode, 'en', { numeric: true }));
  }, [products, query, section, category]);

  function addVariant(product: Product, variant: Variant) {
    // The warning is raised here, not inside the updater: an updater runs during render (twice in dev).
    if ((cart.find((line) => line.variantId === variant.id)?.quantity ?? 0) + 1 > variant.quantity) {
      notify(`المتاح من ${product.name} (${variant.color} / ${variant.size}) ${variant.quantity} بس`, 'error');
      return;
    }
    setCart((lines) => {
      const existing = lines.find((line) => line.variantId === variant.id);
      const wanted = (existing?.quantity ?? 0) + 1;
      if (wanted > variant.quantity) return lines;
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
  useScannerCapture((code) => scan(code), !paying && !returning && !picking && !receipt && !showParked);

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
  // Points pay for part of the invoice only: up to the customer's balance and the shop's ceiling.
  const beforePoints = Math.max(0, subtotal - discountValue - couponValue);
  const redeemCap =
    mode === 'store' && loyalty?.enabled && known && (known.points ?? 0) >= loyalty.minRedeem
      ? Math.min(known.points ?? 0, Math.floor((beforePoints * (loyalty.maxRedeemPercent ?? 100)) / 100 / (loyalty.pointValue || 1)))
      : 0;
  const typedRedeem = Math.min(Math.floor(Number(redeem) || 0), redeemCap);
  const redeemPoints = loyalty && typedRedeem >= loyalty.minRedeem ? typedRedeem : 0;
  const pointsValue = round2(redeemPoints * (loyalty?.pointValue ?? 0));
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

  // A known customer's name, account and points come back from the number alone.
  const buyerPhone = buyer.phone.trim();
  useEffect(() => {
    if (buyerPhone.length < 10) {
      setKnown(null);
      setRedeem('');
      return;
    }
    let current = true;
    api<Customer | null>(`/customers/lookup?phone=${encodeURIComponent(buyerPhone)}`)
      .then((found) => {
        if (!current) return;
        setKnown(found);
        if (!found) setRedeem('');
        else setBuyer((typed) => (typed.name ? typed : { name: found.name, phone: typed.phone }));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [buyerPhone]);

  const saveParked = (list: Parked[]) => {
    setParked(list);
    try {
      window.localStorage.setItem(PARKED_KEY, JSON.stringify(list));
    } catch {}
  };

  /** Set this invoice aside and start a clean one; the pieces stay on the shelf until it is charged. */
  function park() {
    if (cart.length === 0) return;
    saveParked([{ id: newId(), at: new Date().toISOString(), cart, buyer, discount, discountMode }, ...parked]);
    notify('الفاتورة فضلت مفتوحة — ترجعلها من فوق الفاتورة');
    reset();
  }

  function resume(entry: Parked) {
    if (cart.length > 0) saveParked([{ id: newId(), at: new Date().toISOString(), cart, buyer, discount, discountMode }, ...parked.filter((other) => other.id !== entry.id)]);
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
    setPaying(false);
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
      clientRef: newId(),
    };
    /** Straight to the thermal printer when one is set up on this device; the drawer opens for cash. */
    const printNow = (sale: Sale) => {
      const printer = printerSettings();
      if (!printer.enabled || !printer.autoPrint) return;
      printReceipt(sale, store, printer.openDrawer && (sale.paymentMethod === 'CASH' || Boolean(sale.payments?.some((part) => part.method === 'CASH')))).catch((failure) =>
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
        if (!offlineQueue.add({ clientRef: body.clientRef, body, total, queuedAt: new Date().toISOString() })) {
          notify('تعذّر حفظ الفاتورة على الجهاز. السلة لسه موجودة، راجع مساحة التخزين والاتصال قبل إعادة المحاولة.', 'error');
          return;
        }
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
        setPaying(false);
        scanner.current?.focus();
      } else {
        notify(error instanceof Error ? error.message : 'حصل خطأ غير متوقع', 'error');
      }
    } finally {
      setCharging(false);
    }
  }

  const canCheckout =
    cart.length > 0 && (mode === 'store' ? true : customer.customerName.trim().length > 1 && customer.phone.trim().length >= 8 && customer.address.trim().length > 2);

  /** Shop sale: on to the payment step. Delivery order: recorded as it is. */
  function proceed() {
    if (!canCheckout || charging || busy || needsShift) return;
    if (mode !== 'store') return void checkout();
    setSplit(null);
    setPaid('');
    setPaying(true);
  }
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['F2', 'F4', 'F9'].includes(event.key) || document.querySelector('[role="dialog"]')) return;
    event.preventDefault();
    if (event.repeat || busy || charging) return;
    if (event.key === 'F2') {
      setCartOpen(false);
      scanner.current?.focus();
      scanner.current?.select();
    } else if (event.key === 'F4' && parked.length) {
      setShowParked(true);
    } else if (event.key === 'F9' && mode === 'store' && shift) {
      // Never submit a delivery order or confirm a payment from a shortcut.
      proceed();
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <PosBar
        cashier={user.name}
        shiftOpen={shift === undefined ? null : Boolean(shift)}
        openCount={parked.length}
        canPark={cart.length > 0 && mode === 'store'}
        onNew={park}
        onOpenList={() => setShowParked(true)}
        onReturn={() => setReturning(true)}
      />
      {returning && <ReturnFinder onClose={() => setReturning(false)} onChanged={() => mutate()} />}
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex gap-2 px-3 pt-3 sm:px-4 sm:pt-4">
          <div className="relative min-w-0 flex-1">
            <ScanBarcode className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <input
              ref={scanner}
              aria-keyshortcuts="F2"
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
              className="h-12 w-full rounded-tag border border-line-strong bg-surface ps-12 pe-4 sm:pe-16 text-base placeholder:text-faint focus:border-denim focus:outline-none focus:ring-[3px] focus:ring-denim/15"
            />
            <kbd dir="ltr" aria-hidden className="pointer-events-none absolute end-3 top-1/2 hidden -translate-y-1/2 rounded border border-line bg-subtle px-1.5 py-0.5 text-xs text-muted sm:block">F2</kbd>
          </div>
          <FullscreenButton />
          <button type="button" onClick={() => mutate()} aria-label="حدّث الموديلات" title="حدّث الموديلات" className="flex size-12 shrink-0 items-center justify-center rounded-tag border border-line-strong bg-surface text-body hover:text-ink active:scale-[0.97]">
            <RefreshCw className="size-[18px]" aria-hidden />
          </button>
        </div>

        {queue.some((entry) => entry.error) && (
          <div className="mx-3 mt-3 rounded-tag border border-warn/40 bg-warn-soft px-4 py-2.5 text-sm text-warn" role="status">
            <p className="flex items-center gap-2 font-medium">
              <CloudOff className="size-4" aria-hidden />
              فواتير محفوظة على الجهاز رفضها السيرفر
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
            {queue.some((entry) => entry.error) && (
              <button type="button" className="mt-1.5 font-semibold text-denim-strong underline" onClick={() => (offlineQueue.retry(), flushQueue())}>
                أعد إرسال المرفوضة
              </button>
            )}
          </div>
        )}

        {sections.length > 0 && (
          <div
            // One row, as on every till: the sections scroll sideways and the models keep the height.
            className="flex shrink-0 gap-2 overflow-x-auto px-3 pt-3 pb-3 [scrollbar-width:none] sm:px-4"
            role="group"
            aria-label="الأقسام"
          >
            {[{ name: '', count: (products ?? []).length }, ...sections].map((entry) => (
              <button
                key={entry.name || 'all'}
                type="button"
                aria-pressed={section === entry.name}
                onClick={() => {
                  setSection(entry.name);
                  setCategory('');
                }}
                className={cx(
                  'flex h-12 shrink-0 items-center justify-center gap-2 rounded-tag border px-4 text-[15px] font-semibold whitespace-nowrap transition-colors select-none active:scale-[0.98]',
                  section === entry.name ? 'border-denim bg-denim text-white' : 'border-line-strong bg-surface text-ink hover:bg-hover',
                )}
              >
                {entry.name || 'الكل'}
                <span className={cx('num text-[13px] font-medium', section === entry.name ? 'text-white/70' : 'text-muted')}>{num(entry.count)}</span>
              </button>
            ))}
          </div>
        )}
        {kinds.length > 1 && (
          <div className="flex shrink-0 gap-2 overflow-x-auto px-3 pb-3 [scrollbar-width:none] sm:px-4" role="group" aria-label="التصنيفات">
            {[{ name: '', count: 0 }, ...kinds].map((entry) => (
              <button
                key={entry.name || 'all'}
                type="button"
                aria-pressed={category === entry.name}
                onClick={() => setCategory(entry.name)}
                className={cx(
                  'flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[14px] font-semibold whitespace-nowrap transition-colors select-none',
                  category === entry.name ? 'border-denim bg-denim-soft text-denim-strong' : 'border-line bg-surface text-body hover:bg-hover',
                )}
              >
                {entry.name || `كل ${section}`}
                {entry.name && <span className="num text-[12.5px] font-medium text-muted">{num(entry.count)}</span>}
              </button>
            ))}
          </div>
        )}

        <div className={cx('min-h-0 flex-1 overflow-y-auto px-3 pb-3 sm:px-4 sm:pb-4', sections.length === 0 && 'pt-3', cart.length > 0 && 'max-xl:pb-20')}>
          {!products ? (
            <Loading />
          ) : visible.length === 0 ? (
            <Empty title="مفيش موديل بالاسم ده" hint="جرّب كود الموديل، أو امسح الباركود اللي على التيكت." />
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2.5 2xl:grid-cols-[repeat(auto-fill,minmax(150px,1fr))] 2xl:gap-3">
              {visible.map((product) => {
                const stock = sum(product.variants, (variant) => variant.quantity);
                const inCart = sum(cart.filter((line) => product.variants.some((variant) => variant.id === line.variantId)), (line) => line.quantity);
                return (
                  <li key={product.id}>
                    <button
                      type="button"
                      disabled={stock === 0}
                      onClick={() => setPicking(product)}
                      aria-label={`${product.name}، ${egp(priceNow(product))}`}
                      className={cx(
                        'group relative flex h-full w-full flex-col overflow-hidden rounded-card border bg-surface text-start transition-transform select-none hover:border-denim active:scale-[0.97] disabled:opacity-55',
                        inCart > 0 ? 'border-denim ring-2 ring-denim/25' : 'border-line',
                      )}
                    >
                      <div className="relative w-full bg-subtle">
                        <ProductVisual product={product} className="aspect-[5/4] w-full" />
                        {stock === 0 && <span className="absolute start-1.5 top-1.5 rounded-[6px] bg-selvedge px-2 py-0.5 text-[12px] font-semibold text-white">خلص</span>}
                        {product.salePrice && <span className="absolute end-1.5 top-1.5 rounded-[6px] bg-selvedge px-2 py-0.5 text-[12px] font-semibold text-white">عرض</span>}
                        {inCart > 0 && <span className="num absolute start-1.5 bottom-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-denim px-1.5 text-[13px] font-bold text-white">{num(inCart)}</span>}
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1 px-2.5 pt-2 pb-2.5">
                        <p className="line-clamp-2 text-[14px] leading-[1.35] font-semibold text-ink">{product.name}</p>
                        <p className="flex items-baseline justify-between gap-1">
                          <span className="num text-[15px] font-bold whitespace-nowrap text-denim">{egp(priceNow(product))}</span>
                          <span className="num text-[12px] text-muted">{stock > 0 ? `${num(stock)} ق` : ''}</span>
                        </p>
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
          className="animate-rise fixed inset-x-3 bottom-3 z-10 flex h-14 items-center justify-between rounded-tag bg-denim px-5 text-lg font-bold text-white shadow-lift xl:hidden"
        >
          <span>الفاتورة — {num(pieces)} قطعة</span>
          <span className="num">{egp(total)}</span>
        </button>
      )}

      <aside
        className={cx(
          'w-full shrink-0 flex-col bg-surface xl:static xl:z-auto xl:flex xl:w-[27rem] xl:overflow-hidden 2xl:w-[30rem] xl:border-s xl:border-line',
          cartOpen ? 'animate-rise fixed inset-0 z-30 flex' : 'hidden',
        )}
        aria-label="الفاتورة"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-3">
          <h2 className="flex items-baseline gap-2 text-[18px] font-bold text-ink">
            الفاتورة
            {cart.length > 0 && <span className="num rounded-full bg-denim-soft px-2 py-0.5 text-[13px] font-semibold text-denim-strong">{num(pieces)} قطعة</span>}
          </h2>
          <div className="flex items-center gap-2">
            {/* Shop sale or a delivery order: a switch, not two actions. */}
            <div className="flex rounded-tag bg-subtle p-1 ring-1 ring-line ring-inset" role="group" aria-label="نوع العملية">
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
                    'flex h-9 items-center gap-1.5 rounded-[6px] px-3 text-[14px] font-semibold transition-colors select-none',
                    mode === value ? 'bg-surface text-denim-strong shadow-[0_1px_2px_rgb(11_30_61/0.12),0_0_0_1px_var(--color-line)]' : 'text-muted hover:text-ink',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {label}
                </button>
              ))}
            </div>
            <Button size="sm" className="xl:hidden" onClick={() => setCartOpen(false)}>
              <ArrowRight className="size-4" aria-hidden />
              كمّل اختيار
            </Button>
          </div>
        </div>
        {/* Several invoices open at once: jump between them from here; a new one starts from the bar above. */}
        {parked.length > 0 && (
          <div className="flex gap-2 overflow-x-auto border-b border-line px-4 py-2.5" role="list" aria-label="الفواتير المفتوحة">
            {parked.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                role="listitem"
                onClick={() => resume(entry)}
                title={entry.cart.map((line) => line.name).join('، ')}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-tag bg-camel-soft px-2.5 text-[13.5px] font-semibold text-camel transition-colors hover:bg-denim hover:text-white"
              >
                <span className="max-w-24 truncate">{entry.buyer.name || `فاتورة ${num(parked.length - index)}`}</span>
                <span className="num text-[12.5px] opacity-80">{num(sum(entry.cart, (line) => (line.unitPrice - line.unitDiscount) * line.quantity))}</span>
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {cart.length === 0 ? (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-3 px-6 text-center text-muted">
              <ShoppingBag className="size-10" strokeWidth={1.4} aria-hidden />
              <p className="text-[14px]">امسح باركود القطعة، أو اضغط على الموديل واختار مقاسه</p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {cart.map((line) => (
                <li key={line.variantId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{line.name}</p>
                    <p className="flex items-center gap-1.5 text-sm text-muted">
                      <Swatch hex={line.colorHex} size={11} />
                      {line.color}
                      <span className="num rounded-md bg-subtle px-1.5 py-px text-xs font-medium text-body ring-1 ring-line ring-inset">{line.size}</span>
                      {line.quantity > 1 && <span className="num text-[12.5px]">× {num(line.unitPrice - (mode === 'store' ? line.unitDiscount : 0))}</span>}
                    </p>
                  </div>
                  <div className="flex items-center rounded-tag border border-line">
                    <button type="button" onClick={() => changeQuantity(line.variantId, -1)} aria-label={line.quantity === 1 ? 'شيل من الفاتورة' : 'قلّل الكمية'} className="flex size-10 items-center justify-center text-muted hover:text-selvedge">
                      {line.quantity === 1 ? <Trash2 className="size-4" /> : <Minus className="size-4" />}
                    </button>
                    <span className="num w-8 text-center text-[15px] font-semibold">{line.quantity}</span>
                    <button type="button" onClick={() => changeQuantity(line.variantId, 1)} aria-label="زوّد الكمية" className="flex size-10 items-center justify-center text-muted hover:text-denim">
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
        <div className="border-t border-line bg-surface px-4 pt-3 pb-4 shadow-[0_-8px_16px_-12px_rgb(11_30_61/0.12)]">
          {mode === 'store' && (
            <div className="mb-3">
              <div className="grid grid-cols-4 gap-2">
                {([
                  ['discount', discountValue > 0 ? `خصم ${num(discountValue)}` : 'خصم', Percent],
                  ['coupon', coupon ? coupon.code : 'كوبون', Ticket],
                  ['buyer', buyer.phone ? buyer.name || buyer.phone : 'عميل', UserRound],
                  ['seller', sellerId ? (staff?.find((entry) => entry.id === sellerId)?.name ?? 'بائع') : 'بائع', BadgeCheck],
                ] as const).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    aria-expanded={extra === key}
                    onClick={() => setExtra(extra === key ? null : key)}
                    className={cx(
                      'flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-tag border px-1.5 text-[13.5px] font-semibold transition-colors',
                      (key === 'discount' ? discountValue > 0 : key === 'coupon' ? coupon : key === 'buyer' ? buyer.phone : sellerId)
                        ? 'border-denim bg-denim-soft text-denim-strong'
                        : extra === key
                          ? 'border-denim text-denim-strong'
                          : 'border-dashed border-line-strong text-body hover:border-denim hover:text-denim-strong',
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
              {extra === 'discount' && (
                <div className="mt-2 flex">
                  <Input type="number" min={0} dir="ltr" autoFocus placeholder="0" aria-label="خصم على الفاتورة" value={discount} onChange={(event) => setDiscount(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && setExtra(null)} className="rounded-e-none" />
                  {(['amount', 'percent'] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={discountMode === value}
                      onClick={() => setDiscountMode(value)}
                      className={cx('num w-14 shrink-0 border border-s-0 border-line text-sm font-semibold last:rounded-e-tag', discountMode === value ? 'bg-denim text-white' : 'bg-surface text-body hover:bg-denim-soft')}
                    >
                      {value === 'amount' ? 'ج.م' : '%'}
                    </button>
                  ))}
                </div>
              )}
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
                  <Input dir="ltr" inputMode="tel" autoFocus aria-label="موبايل العميل" placeholder="موبايل العميل" value={buyer.phone} onChange={(event) => setBuyer({ ...buyer, phone: event.target.value.replace(/[^\d+]/g, '') })} />
                  <Input aria-label="اسم العميل" placeholder="الاسم" value={buyer.name} onChange={(event) => setBuyer({ ...buyer, name: event.target.value })} />
                  {known && <KnownLine known={known} loyalty={loyalty} />}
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

          <dl className="space-y-1 text-[14.5px]">
            <div className="flex justify-between text-body">
              <dt>المجموع، {num(pieces)} قطعة</dt>
              <dd className="num">{egp(subtotal)}</dd>
            </div>
            {discountValue > 0 && (
              <div className="flex justify-between text-selvedge">
                <dt>خصم</dt>
                <dd className="num">− {egp(discountValue)}</dd>
              </div>
            )}
            {couponValue > 0 && (
              <div className="flex justify-between text-selvedge">
                <dt>كوبون {coupon?.code}</dt>
                <dd className="num">− {egp(couponValue)}</dd>
              </div>
            )}
            {pointsValue > 0 && (
              <div className="flex justify-between text-selvedge">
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
          </dl>
          {/* The one action of the screen: its label carries the amount, as on every till. */}
          <button
            type="button"
            disabled={!canCheckout || busy || charging}
            onClick={proceed}
            aria-keyshortcuts={mode === 'store' ? 'F9' : undefined}
            title={mode === 'store' ? 'فتح التحصيل (F9)' : undefined}
            className="mt-3 flex h-16 w-full items-center justify-between gap-3 rounded-tag bg-denim px-5 text-white transition-colors select-none hover:bg-denim-strong active:scale-[0.99] disabled:bg-hover disabled:text-faint"
          >
            <span className="text-[18px] font-bold">{mode === 'store' ? 'تحصيل' : 'تسجيل طلب الشحن'}</span>
            {mode === 'store' && <kbd dir="ltr" aria-hidden className="me-auto hidden rounded border border-current/30 px-1.5 text-xs sm:inline">F9</kbd>}
            <span className="num text-[24px] leading-none font-bold">{egp(total)}</span>
          </button>
        </div>
        )}
      </aside>
      </div>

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
      {paying && (
        <PayModal
          total={total}
          method={method}
          split={split}
          paid={paid}
          buyer={buyer}
          known={known}
          loyalty={loyalty}
          redeem={redeem}
          redeemCap={redeemCap}
          redeemPoints={redeemPoints}
          busy={charging}
          onMethod={(value) => (setSplit(null), setPaid(''), setMethod(value))}
          onSplit={setSplit}
          onPaid={setPaid}
          onBuyer={setBuyer}
          onRedeem={setRedeem}
          onClose={() => setPaying(false)}
          onConfirm={() => checkout()}
        />
      )}
      {receipt && <ReceiptModal sale={receipt} onClose={() => setReceipt(null)} />}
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
                    <p className="text-[13.5px] text-muted">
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

/** The till's own bar: the shop's mark, who is on the till, and the few things a cashier reaches for. */
/**
 * A customer is back with a piece: find the invoice by its number (printed on the receipt) or the customer's mobile,
 * then take pieces back under the shop's terms.
 */
function ReturnFinder({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const scanned = useInvoiceScan(query);
  const term = scanned ? '' : query.trim();
  const { data: sales, mutate } = useSWR<Sale[]>(term.length >= 1 ? `/sales?q=${encodeURIComponent(term)}` : '/sales?q=', fetcher, { keepPreviousData: true });
  const open = sales?.find((sale) => sale.id === openId);

  if (scanned) return <ScannedInvoice target={scanned} close={() => setQuery('')} changed={() => { mutate(); onChanged(); }} />;
  if (open) {
    return (
      <SaleModal
        sale={open}
        onClose={() => setOpenId(null)}
        onChanged={() => {
          mutate();
          onChanged();
        }}
      />
    );
  }
  return (
    <Modal title="مرتجع من عميل" onClose={onClose} footer={<Button onClick={onClose}>إغلاق</Button>}>
      <Field label="رقم الفاتورة أو موبايل العميل">
        <Input autoFocus dir="ltr" inputMode="numeric" placeholder="1042" value={query} onChange={(event) => setQuery(event.target.value)} className="h-12 text-base" />
      </Field>
      <p className="mt-4 mb-1 text-sm font-semibold text-ink">{term ? 'نتيجة البحث' : 'آخر الفواتير'}</p>
      {!sales ? (
        <Loading />
      ) : sales.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">مفيش فاتورة بالرقم أو الموبايل ده.</p>
      ) : (
        <ul className="max-h-[46dvh] divide-y divide-line overflow-y-auto">
          {sales.slice(0, 30).map((sale) => {
            const left = sum(sale.items, (item) => item.quantity - item.returnedQty);
            return (
              <li key={sale.id}>
                <button type="button" disabled={left === 0} onClick={() => setOpenId(sale.id)} className="flex w-full items-center gap-3 px-1 py-3 text-start transition-colors hover:bg-hover disabled:opacity-50">
                  <span className="num w-16 shrink-0 font-bold text-ink" dir="ltr">
                    {saleNumber(sale.seq)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ink">{[...new Set(sale.items.map((item) => item.name))].join('، ')}</span>
                    <span className="num block text-[13.5px] text-muted">
                      {formatDateTime(sale.createdAt)}
                      {sale.customerName ? ` — ${sale.customerName}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-end">
                    <span className="num block font-semibold text-ink">{egp(sale.total)}</span>
                    {left === 0 && <span className="block text-[13px] text-selvedge">رجعت كلها</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

function FullscreenButton() {
  const notify = useToast();
  const [active, setActive] = useState(false);
  const label = active ? 'الخروج من ملء الشاشة' : 'ملء الشاشة';
  const Icon = active ? Minimize2 : Maximize2;

  useEffect(() => {
    const update = () => setActive(Boolean(document.fullscreenElement));
    update();
    document.addEventListener('fullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      if (document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  async function toggle() {
    try {
      // Include dialogs, receipts and offline warnings rendered outside the POS page.
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      notify('المتصفح مش سامح بملء الشاشة. جرّب من متصفح بيدعم الخاصية.', 'error');
    }
  }

  return (
    <button type="button" title={label} aria-label={label} onClick={toggle}
      className="flex h-12 shrink-0 items-center justify-center gap-2 rounded-tag border border-line-strong bg-surface px-3 text-sm font-semibold text-denim-strong hover:bg-hover">
      <Icon className="size-[18px]" aria-hidden />
      <span className="hidden lg:inline">{label}</span>
    </button>
  );
}

function PosBar({ cashier, shiftOpen, openCount, canPark, onNew, onOpenList, onReturn }: { cashier: string; shiftOpen: boolean | null; openCount: number; canPark: boolean; onNew: () => void; onOpenList: () => void; onReturn: () => void }) {
  const [clock, setClock] = useState('');
  useEffect(() => {
    const tick = () => setClock(new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' }).format(new Date()));
    tick();
    const timer = window.setInterval(tick, 20_000);
    return () => window.clearInterval(timer);
  }, []);
  const ghost = 'flex h-9 shrink-0 items-center gap-1.5 rounded-tag border border-white/15 px-3 text-[13.5px] font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-40';
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b-[3px] border-camel-bright bg-denim-deep px-3 text-white sm:px-4 print:hidden">
      <BrandMark invert className="size-8" />
      <Wordmark className="text-[16px]" />
      <div className="ms-3 hidden min-w-0 items-center gap-3 text-[13px] text-white/55 md:flex">
        <span className="truncate">
          الكاشير: <b className="font-semibold text-white">{cashier || '\u00a0'}</b>
        </span>
        <span className="num">{clock}</span>
      </div>
      <div className="ms-auto flex min-w-0 items-center gap-1.5">
        {shiftOpen !== null && (
          <Link href="/shift" className={ghost}>
            <span className={cx('size-2 rounded-full', shiftOpen ? 'bg-[#4fd08c]' : 'bg-white/35')} aria-hidden />
            <span className="hidden sm:inline">{shiftOpen ? 'الوردية مفتوحة' : 'مفيش وردية'}</span>
          </Link>
        )}
        <button type="button" disabled={!canPark} onClick={onNew} className="flex h-9 shrink-0 items-center gap-1.5 rounded-tag bg-camel-bright px-3 text-[13.5px] font-bold text-ink transition-colors hover:bg-[#6ba6ff] disabled:opacity-45">
          <FilePlus2 className="size-4" aria-hidden />
          <span className="hidden sm:inline">فاتورة جديدة</span>
        </button>
        <button type="button" disabled={openCount === 0} onClick={onOpenList} aria-keyshortcuts="F4" title="الفواتير المفتوحة (F4)" className={ghost} aria-label="الفواتير المفتوحة">
          <Layers className="size-4" aria-hidden />
          <span className="hidden lg:inline">الفواتير المفتوحة</span>
          <kbd dir="ltr" aria-hidden className="hidden rounded border border-white/30 px-1 text-xs xl:inline">F4</kbd>
          {openCount > 0 && <span className="num rounded-[5px] bg-camel-bright px-1.5 text-[12px] leading-5 font-bold text-ink">{openCount}</span>}
        </button>
        <button type="button" disabled={!shiftOpen} onClick={onReturn} className={ghost} aria-label="مرتجع">
          <Undo2 className="size-4" aria-hidden />
          <span className="hidden sm:inline">مرتجع</span>
        </button>
        <Link href="/" aria-label="باقي السيستم" title="باقي السيستم" className="flex size-9 shrink-0 items-center justify-center rounded-tag text-white/70 hover:bg-white/10 hover:text-white">
          <LayoutDashboard className="size-[18px]" aria-hidden />
        </Link>
        <button
          type="button"
          aria-label="تسجيل الخروج"
          title="تسجيل الخروج"
          onClick={() => {
            session.clear();
            window.location.replace(appUrl('/login'));
          }}
          className="flex size-9 shrink-0 items-center justify-center rounded-tag text-white/70 hover:bg-white/10 hover:text-white"
        >
          <LogOut className="size-[18px]" aria-hidden />
        </button>
      </div>
    </header>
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

export function ReceiptModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const change = Number(sale.paid) - Number(sale.total);
  const { data: store } = useSWR<StoreSettings>('/settings/store', fetcher);
  return (
    <Modal
      title={sale.seq ? 'اتحصّلت' : 'اتحفظت على الجهاز'}
      onClose={onClose}
      footer={
        <>
          <ReceiptPrintButton sale={sale} store={store} label="اطبع الفاتورة" browserFallback />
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

/** What the shop knows about the buyer, in one line: their account, their level and their points. */
function KnownLine({ known, loyalty }: { known: Customer; loyalty: LoyaltySettings | undefined }) {
  return (
    <p className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-muted">
      {loyalty?.enabled && known.tier && (
        <span className="inline-flex items-center gap-1 rounded-[6px] bg-denim-soft px-2 py-0.5 text-xs font-semibold text-denim-strong">
          <Award className="size-3.5" aria-hidden />
          {known.tier}
        </span>
      )}
      {loyalty?.enabled && (
        <span>
          <span className="num font-semibold text-ink">{num(known.points ?? 0)}</span> نقطة
        </span>
      )}
      {(known.balance ?? 0) > 0 && (
        <span>
          عليه <span className="num font-medium text-selvedge">{egp(known.balance ?? 0)}</span>
        </span>
      )}
      {(known.balance ?? 0) < 0 && (
        <span>
          له رصيد <span className="num font-medium text-ok">{egp(-(known.balance ?? 0))}</span>
        </span>
      )}
      {known.creditLimit != null && (
        <span>
          حد الآجل <span className="num">{egp(known.creditLimit)}</span>
        </span>
      )}
    </p>
  );
}

/** Notes a customer is likely to hand over for this total: the exact amount, then the next round figures. */
function quickCash(total: number) {
  const options = new Set<number>();
  for (const step of [50, 100, 200, 500]) {
    const up = Math.ceil(total / step) * step;
    if (up > total) options.add(up);
  }
  return [...options].sort((one, other) => one - other).slice(0, 4);
}

/**
 * The payment step: how the invoice is settled, what the customer handed over and the change, and who the customer is.
 * One screen, so a cash sale is two touches after the last scan.
 */
function PayModal({
  total,
  method,
  split,
  paid,
  buyer,
  known,
  loyalty,
  redeem,
  redeemCap,
  redeemPoints,
  busy,
  onMethod,
  onSplit,
  onPaid,
  onBuyer,
  onRedeem,
  onClose,
  onConfirm,
}: {
  total: number;
  method: PaymentMethod;
  split: Part[] | null;
  paid: string;
  buyer: { name: string; phone: string };
  known: Customer | null;
  loyalty: LoyaltySettings | undefined;
  redeem: string;
  redeemCap: number;
  redeemPoints: number;
  busy: boolean;
  onMethod: (method: PaymentMethod) => void;
  onSplit: (parts: Part[] | null) => void;
  onPaid: (value: string) => void;
  onBuyer: (buyer: { name: string; phone: string }) => void;
  onRedeem: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [splitting, setSplitting] = useState(false);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const value = (entry: PaymentMethod) => Math.max(0, Number(amounts[entry]) || 0);
  const left = round2(total - sum(methods, value));
  const parts = methods.map((entry) => ({ method: entry, amount: round2(value(entry)) })).filter((part) => part.amount > 0);
  const splitReady = splitting && left === 0 && parts.length >= 2;
  const key = JSON.stringify(parts);
  // The invoice carries the split only while its amounts add up to the total.
  useEffect(() => {
    onSplit(splitReady ? (JSON.parse(key) as Part[]) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitReady, key]);

  const cashPart = splitting ? value('CASH') : method === 'CASH' ? total : 0;
  const creditPart = splitting ? value('CREDIT') : method === 'CREDIT' ? total : 0;
  const received = paid === '' ? cashPart : Number(paid) || 0;
  const change = round2(received - cashPart);
  const hasPhone = buyer.phone.trim().length >= 8;
  const needsBuyer = creditPart > 0 && !(hasPhone && buyer.name.trim().length > 1);
  const ready = (!splitting || splitReady) && change >= 0 && !needsBuyer && (!hasPhone || buyer.name.trim().length > 1);
  // What this invoice adds to the customer's points, at their level's rate.
  const multiplier = loyalty?.tiers?.find((tier) => tier.name === known?.tier)?.multiplier ?? loyalty?.tiers?.[0]?.multiplier ?? 1;
  const earns = loyalty?.enabled && hasPhone ? Math.floor((total / loyalty.spendPerPoint) * multiplier) : 0;

  const press = (digit: string) => {
    if (digit === 'back') return onPaid(paid.slice(0, -1));
    if (digit === '.' && paid.includes('.')) return;
    if (paid.replace('.', '').length >= 8) return;
    onPaid(paid + digit);
  };

  return (
    <Modal
      title="تحصيل الفاتورة"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>رجوع للفاتورة</Button>
          <Button variant="primary" size="lg" busy={busy} disabled={!ready} onClick={onConfirm} className="min-w-52 text-[16px] font-bold">
            تأكيد التحصيل <span className="num">{egp(total)}</span>
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-4">
          <div className="flex items-baseline justify-between rounded-card bg-denim-deep px-5 py-4 text-white">
            <span className="text-[15px] text-white/70">المطلوب</span>
            <span className="num text-[32px] leading-none font-bold">{egp(total)}</span>
          </div>

          <div className="grid grid-cols-3 gap-2" role="group" aria-label="طريقة الدفع">
            {methods.map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={!splitting && method === entry}
                onClick={() => {
                  setSplitting(false);
                  onMethod(entry);
                }}
                className={cx(
                  'h-14 rounded-tag border text-[15.5px] font-semibold transition-colors select-none active:scale-[0.98]',
                  !splitting && method === entry ? 'border-denim bg-denim text-white' : 'border-line-strong bg-surface text-ink hover:border-denim',
                )}
              >
                {entry === 'CREDIT' ? 'آجل' : paymentLabels[entry]}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={splitting}
              onClick={() => {
                setSplitting(true);
                onPaid('');
              }}
              className={cx(
                'flex h-14 items-center justify-center gap-2 rounded-tag border text-[15.5px] font-semibold transition-colors select-none active:scale-[0.98]',
                splitting ? 'border-denim bg-denim text-white' : 'border-line-strong bg-surface text-ink hover:border-denim',
              )}
            >
              <Split className="size-4" aria-hidden />
              أكثر من طريقة
            </button>
          </div>

          {splitting && (
            <div className="rounded-card bg-subtle p-3 ring-1 ring-line ring-inset">
              <div className="grid gap-2 sm:grid-cols-2">
                {methods.map((entry) => (
                  <label key={entry} className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-[14px] text-body">{entry === 'CREDIT' ? 'آجل' : paymentLabels[entry]}</span>
                    <Input type="number" min={0} dir="ltr" placeholder="0" value={amounts[entry] ?? ''} onChange={(event) => setAmounts({ ...amounts, [entry]: event.target.value })} />
                    <button type="button" disabled={left <= 0} onClick={() => setAmounts({ ...amounts, [entry]: String(round2(value(entry) + left)) })} className="shrink-0 rounded-tag px-2 py-2 text-[13px] font-semibold text-denim hover:bg-denim-soft disabled:opacity-40">
                      الباقي
                    </button>
                  </label>
                ))}
              </div>
              <p className={cx('mt-2 text-[13.5px] font-semibold', left === 0 ? 'text-ok' : 'text-selvedge')}>
                {left === 0 ? (parts.length >= 2 ? 'المبالغ تساوي الإجمالي' : 'وزّع المبلغ على طريقتين على الأقل') : left > 0 ? `متبقٍ ${num(left)} ج.م` : `زيادة ${num(-left)} ج.م`}
              </p>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-[14px] font-semibold text-ink">
              العميل <span className="font-normal text-muted">{creditPart > 0 ? '(مطلوب للبيع الآجل)' : '(اختياري)'}</span>
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Input dir="ltr" inputMode="tel" aria-label="موبايل العميل" placeholder="01xxxxxxxxx" value={buyer.phone} onChange={(event) => onBuyer({ ...buyer, phone: event.target.value.replace(/[^\d+]/g, '') })} />
              <Input aria-label="اسم العميل" placeholder="الاسم" value={buyer.name} onChange={(event) => onBuyer({ ...buyer, name: event.target.value })} />
              {known && <KnownLine known={known} loyalty={loyalty} />}
            </div>
            {creditPart > 0 && hasPhone && (
              <p className="mt-2 rounded-tag bg-warn-soft px-3 py-2 text-[13.5px] text-warn">
                {num(creditPart)} ج.م تُسجَّل على حساب {buyer.name || 'العميل'}
                {known?.balance ? ` (عليه الآن ${num(known.balance)})` : ''}
              </p>
            )}
            {loyalty?.enabled && hasPhone && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-tag bg-denim-soft px-3 py-2 text-[13.5px] text-denim-strong">
                <span>
                  يكسب <span className="num font-bold">{num(earns)}</span> نقطة من هذه الفاتورة
                </span>
                {redeemCap > 0 && (
                  <span className="ms-auto flex items-center gap-2">
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      استبدال نقاط
                      <Input type="number" min={0} max={redeemCap} dir="ltr" placeholder="0" aria-label="عدد النقاط المستبدلة" className="h-9 w-20 bg-surface" value={redeem} onChange={(event) => onRedeem(event.target.value)} />
                    </label>
                    <button type="button" onClick={() => onRedeem(redeemPoints === redeemCap ? '' : String(redeemCap))} className="rounded-tag bg-surface px-2.5 py-1.5 text-[13px] font-semibold ring-1 ring-denim/30 hover:bg-denim hover:text-white">
                      {redeemPoints === redeemCap ? 'إلغاء' : `الحد الأقصى ${num(redeemCap)}`}
                    </button>
                  </span>
                )}
                {redeemCap > 0 && Number(redeem) > 0 && redeemPoints === 0 && <span className="basis-full text-selvedge">أقل عدد يُستبدل {num(loyalty.minRedeem)} نقطة</span>}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0">
          {cashPart > 0 ? (
            <>
              <p className="mb-1.5 text-[14px] font-semibold text-ink">المستلم من العميل</p>
              <div className={cx('num flex h-14 items-center justify-end rounded-tag border bg-surface px-4 text-[26px] font-bold', change < 0 ? 'border-selvedge text-selvedge' : 'border-line-strong text-ink')} dir="ltr" aria-live="polite">
                {paid === '' ? <span className="text-faint">{num(cashPart)}</span> : paid}
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {quickCash(cashPart).map((option) => (
                  <button key={option} type="button" onClick={() => onPaid(String(option))} className="num h-10 rounded-tag bg-denim-soft text-[14px] font-semibold text-denim-strong hover:bg-denim hover:text-white">
                    {num(option)}
                  </button>
                ))}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1.5" dir="ltr">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    aria-label={digit === 'back' ? 'امسح آخر رقم' : digit}
                    onClick={() => press(digit)}
                    className="num flex h-12 items-center justify-center rounded-tag border border-line bg-surface text-[19px] font-semibold text-ink select-none hover:bg-hover active:scale-[0.97]"
                  >
                    {digit === 'back' ? <Delete className="size-5" aria-hidden /> : digit}
                  </button>
                ))}
              </div>
              <div className={cx('mt-2 flex items-baseline justify-between rounded-tag px-4 py-3', change < 0 ? 'bg-selvedge-soft text-selvedge' : 'bg-ok/10 text-ok')}>
                <span className="text-[14.5px] font-semibold">{change < 0 ? 'ناقص' : 'الباقي للعميل'}</span>
                <span className="num text-[22px] leading-none font-bold">{egp(Math.abs(change))}</span>
              </div>
            </>
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-card bg-subtle px-5 text-center ring-1 ring-line ring-inset">
              <p className="text-[15px] font-semibold text-ink">{splitting ? 'لا يوجد جزء نقدي' : `المبلغ كله ${method === 'CREDIT' ? 'على الحساب' : paymentLabels[method]}`}</p>
              <p className="text-[13.5px] text-muted">{method === 'CREDIT' && !splitting ? 'يُضاف إلى حساب العميل ولا يدخل الدرج.' : 'لا يدخل الدرج نقد من هذه الفاتورة.'}</p>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
