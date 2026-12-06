'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CloudOff, FilePlus2, LayoutDashboard, Layers, LogOut, Minus, Plus, Printer, RefreshCw, ScanBarcode, ShoppingBag, Split, Store, Trash2, Truck, Undo2, BadgeCheck, Ticket, UserRound } from 'lucide-react';
import { ApiError, api, fetcher, session } from '@/lib/api';
import { flushQueue, offlineQueue, type QueuedSale } from '@/lib/offline';
import { printReceipt, printerSettings } from '@/lib/printer';
import { cleanScan, isScanEnd, scannerSettings } from '@/lib/devices';
import { useScannerCapture } from '@/lib/use-scanner';
import { useUser } from '@/components/shell';
import { egp, num, paymentLabels, priceNow, saleNumber, orderNumber, formatDateTime, sum } from '@/lib/format';
import type { Customer, LoyaltySettings, OnlineOrder, PaymentMethod, Product, Sale, StoreSettings, Variant } from '@/lib/types';
import { BrandMark, Wordmark, Button, Empty, Field, Input, Loading, Modal, Select, Swatch, cx, useAction, useToast } from '@/components/ui';
import { VariantMatrix, matrixFromVariants } from '@/components/matrix';
import { ProductVisual } from '@/components/product-tile';
import { Receipt } from '@/components/receipt';
import { SaleModal } from '@/components/sale-return';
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
  const [extra, setExtra] = useState<'coupon' | 'buyer' | 'seller' | null>(null);
  const [charging, setCharging] = useState(false);
  /** The step after the order is rung up: who is buying. */
  const [asking, setAsking] = useState(false);
  const [returning, setReturning] = useState(false);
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

  // Sections on the first row; the classifications of the chosen section on a second one.
  const sections = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const product of products ?? []) {
      if (!product.category) continue;
      const section = sectionOf(product);
      const kinds = map.get(section) ?? new Map<string, number>();
      kinds.set(product.category.name, (kinds.get(product.category.name) ?? 0) + 1);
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
        (!category || product.category?.name === category) &&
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
  useScannerCapture((code) => scan(code), !asking && !returning);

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
    <div className="flex h-dvh flex-col bg-canvas">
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
              className="h-12 w-full rounded-tag border border-line-strong bg-surface ps-12 pe-4 text-base placeholder:text-faint focus:border-denim focus:outline-none focus:ring-[3px] focus:ring-denim/15"
            />
          </div>
          <button type="button" onClick={() => mutate()} aria-label="حدّث الموديلات" title="حدّث الموديلات" className="flex size-12 shrink-0 items-center justify-center rounded-tag border border-line-strong bg-surface text-body hover:text-ink active:scale-[0.97]">
            <RefreshCw className="size-[18px]" aria-hidden />
          </button>
        </div>

        {queue.length > 0 && (
          <div className="mx-3 mt-3 rounded-tag border border-warn/40 bg-warn-soft px-4 py-2.5 text-sm text-warn" role="status">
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

        {sections.length > 0 && (
          <div
            // Every section stays on screen: one row when they fit, otherwise two even rows.
            style={{ '--cols': sections.length + 1 > 6 ? Math.ceil((sections.length + 1) / 2) : sections.length + 1 } as React.CSSProperties}
            className="flex shrink-0 gap-2 px-3 pt-3 pb-3 max-sm:overflow-x-auto sm:grid sm:grid-cols-[repeat(var(--cols),minmax(0,1fr))] sm:px-4"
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
                  'flex h-11 shrink-0 items-center justify-center gap-2 rounded-tag border px-3.5 text-[15px] font-semibold transition-colors select-none active:scale-[0.98]',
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
          <div className="flex shrink-0 gap-2 px-3 pb-3 max-sm:overflow-x-auto sm:flex-wrap sm:px-4" role="group" aria-label="التصنيفات">
            {[{ name: '', count: 0 }, ...kinds].map((entry) => (
              <button
                key={entry.name || 'all'}
                type="button"
                aria-pressed={category === entry.name}
                onClick={() => setCategory(entry.name)}
                className={cx(
                  'flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold transition-colors select-none',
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
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 lg:grid-cols-[repeat(auto-fill,minmax(164px,1fr))] lg:gap-4">
              {visible.map((product) => {
                const stock = sum(product.variants, (variant) => variant.quantity);
                return (
                  <li key={product.id}>
                    <button
                      type="button"
                      disabled={stock === 0}
                      onClick={() => setPicking(product)}
                      aria-label={`${product.name}، ${egp(priceNow(product))}`}
                      className="group flex h-full w-full flex-col overflow-hidden rounded-card border border-line bg-surface text-start transition-transform select-none hover:border-denim active:scale-[0.97] disabled:opacity-55"
                    >
                      <div className="relative w-full bg-subtle">
                        <ProductVisual product={product} className="aspect-square w-full" />
                        <span className={cx('num absolute start-2 top-2 rounded-[6px] px-2 py-0.5 text-[12.5px] font-semibold', stock === 0 ? 'bg-selvedge text-white' : 'bg-surface/90 text-ink')}>
                          {stock === 0 ? 'خلص' : `${num(stock)} قطعة`}
                        </span>
                        {product.salePrice && <span className="absolute end-2 top-2 rounded-[6px] bg-selvedge px-2 py-0.5 text-[12.5px] font-semibold text-white">عرض</span>}
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                        <div>
                          <p className="line-clamp-2 text-[15px] leading-snug font-bold text-ink">{product.name}</p>
                          <p className="num mt-0.5 text-[13px] text-muted">{product.modelCode}</p>
                        </div>
                        <p className="num text-[16px] font-bold whitespace-nowrap text-denim">
                          {egp(priceNow(product))}
                          {product.salePrice && <s className="ms-1.5 text-[13.5px] font-normal text-muted">{num(product.price)}</s>}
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
        <div className="border-t border-line bg-surface px-4 pt-3.5 pb-4 shadow-[0_-8px_16px_-12px_rgb(11_30_61/0.12)]">
          {mode === 'store' && (
            <>
              <div className="mb-3 flex gap-1.5" role="group" aria-label="طريقة الدفع">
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
                      'h-11 min-w-0 flex-1 rounded-tag border text-[14.5px] font-semibold transition-colors',
                      !split && method === value ? 'border-denim bg-denim text-white' : 'border-line-strong bg-surface text-body hover:border-denim hover:text-denim-strong',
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
                  className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-tag border transition-colors disabled:opacity-50', split ? 'border-denim bg-denim-soft text-denim' : 'border-line bg-surface text-muted hover:border-denim')}
                >
                  <Split className="size-4" aria-hidden />
                </button>
              </div>
              {split && (
                <p className="mb-3 rounded-tag bg-surface px-3 py-2 text-[13.5px] text-body">
                  {split.map((part) => `${paymentLabels[part.method]} ${num(part.amount)}`).join(' + ')}
                </p>
              )}
              {creditPart > 0 && (
                <p className={cx('mb-3 rounded-tag px-3 py-2 text-[13.5px]', buyer.phone.trim().length >= 8 ? 'bg-warn-soft text-warn' : 'bg-selvedge-soft text-selvedge')}>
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
              <div className="grid grid-cols-3 gap-2">
                {([
                  ['coupon', coupon ? `كوبون ${coupon.code}` : 'كوبون', Ticket],
                  ['buyer', buyer.phone ? buyer.name || buyer.phone : 'عميل', UserRound],
                  ['seller', sellerId ? (staff?.find((entry) => entry.id === sellerId)?.name ?? 'بائع') : 'بائع', BadgeCheck],
                ] as const).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    aria-expanded={extra === key}
                    onClick={() => setExtra(extra === key ? null : key)}
                    className={cx(
                      'flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-tag border px-2 text-[14px] font-semibold transition-colors',
                      (key === 'coupon' ? coupon : key === 'buyer' ? buyer.phone : sellerId)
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
                    <p className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-muted">
                      {(known.balance ?? 0) > 0 && <span>عليه <span className="num font-medium text-selvedge">{egp(known.balance ?? 0)}</span></span>}
                      {(known.balance ?? 0) < 0 && <span>له رصيد <span className="num font-medium text-ok">{egp(-(known.balance ?? 0))}</span></span>}
                      {known.creditLimit != null && <span>حد الآجل <span className="num">{egp(known.creditLimit)}</span></span>}
                      {loyalty?.enabled && <span><span className="num font-medium text-ink">{num(known.points ?? 0)}</span> نقطة</span>}
                    </p>
                  )}
                  {known && loyalty?.enabled && (known.points ?? 0) >= loyalty.minRedeem && (
                    <label className="col-span-2 flex items-center gap-2 text-[13.5px] text-body">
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

          <div className="rounded-card bg-subtle px-3.5 py-3 ring-1 ring-line ring-inset">
          <dl className="space-y-1.5 text-[14.5px]">
            <div className="flex justify-between text-body">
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

          <div className="mt-2.5 flex items-baseline justify-between border-t border-line-strong pt-2.5">
            <span className="text-[16px] font-bold text-ink">الإجمالي</span>
            <span className="num text-[28px] leading-9 font-bold text-ink">{egp(total)}</span>
          </div>
          </div>
          <Button variant="primary" size="lg" busy={busy || charging} disabled={!canCheckout} onClick={() => (mode === 'store' && buyer.phone.trim().length < 8 ? setAsking(true) : checkout())} className="mt-3 h-14 w-full text-[17px] font-bold">
            {mode === 'store' ? 'تحصيل' : 'تسجيل طلب الشحن'}
          </Button>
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
  const term = query.trim();
  const { data: sales, mutate } = useSWR<Sale[]>(term.length >= 1 ? `/sales?q=${encodeURIComponent(term)}` : '/sales?q=', fetcher, { keepPreviousData: true });
  const open = sales?.find((sale) => sale.id === openId);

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

/** The section a model sits in: its classification's parent, or the classification itself when it has none. */
const sectionOf = (product: Product) => product.category?.parent?.name ?? product.category?.name ?? '';

function PosBar({ cashier, shiftOpen, openCount, canPark, onNew, onOpenList, onReturn }: { cashier: string; shiftOpen: boolean | null; openCount: number; canPark: boolean; onNew: () => void; onOpenList: () => void; onReturn: () => void }) {
  const router = useRouter();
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
        <button type="button" disabled={openCount === 0} onClick={onOpenList} className={ghost} aria-label="الفواتير المفتوحة">
          <Layers className="size-4" aria-hidden />
          <span className="hidden lg:inline">الفواتير المفتوحة</span>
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
            router.replace('/login');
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
        {found && <p className="text-[13.5px] text-muted">عميل مسجّل قبل كده{(found.balance ?? 0) > 0 && <> — عليه <span className="num font-medium text-selvedge">{egp(found.balance ?? 0)}</span></>}</p>}
        {required && <p className="text-[13.5px] text-muted">في جزء من الفاتورة على الحساب، فلازم بيانات العميل.</p>}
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
