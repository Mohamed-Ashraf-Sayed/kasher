'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Factory, FileText, PackagePlus, Pencil, Plus, Shirt, Tags, Trash2, Wallet } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, sum, todayIso } from '@/lib/format';
import type { Product } from '@/lib/types';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, StatCard, StatGrid, TableCard, cx, table, useAction } from '@/components/ui';
import { VariantMatrix, cellKey, matrixFromVariants } from '@/components/matrix';
import { ProductPicker } from '@/components/product-picker';
import { LabelRun } from '@/components/labels';
import { useUser } from '@/components/shell';
import { StatementModal } from '@/components/statement';
import { SourceSelect, sourceOf } from '@/components/accounts';

interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  notes?: string | null;
  openingBalance: number;
  invoices: number;
  bought: number;
  balance: number;
}

interface Purchase {
  id: string;
  seq: number;
  invoiceNo: string | null;
  total: string;
  paid: string;
  returned: string;
  createdAt: string;
  supplier: { name: string };
  items: {
    id: string;
    quantity: number;
    returnedQty: number;
    unitCost: string;
    variant: { sku: string; barcode: string | null; color: string; colorHex: string | null; size: string; price: string | null; product: { name: string; modelCode?: string; price: string; salePrice?: string | null } };
  }[];
}

export default function PurchasesPage() {
  const user = useUser();
  const isAdmin = user.capabilities.includes('purchasing');
  const { data: suppliers, mutate: reloadSuppliers } = useSWR<Supplier[]>(isAdmin ? '/suppliers' : null, fetcher);
  const { data: purchases, mutate: reloadPurchases } = useSWR<Purchase[]>(isAdmin ? '/purchases' : null, fetcher);
  const [adding, setAdding] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [paying, setPaying] = useState<Supplier | null>(null);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [statement, setStatement] = useState<Supplier | null>(null);
  const [returning, setReturning] = useState<Purchase | null>(null);
  /** The invoice whose tags are being printed; set right after an invoice is saved, or from its row. */
  const [labelling, setLabelling] = useState<string | null>(null);
  const labelled = labelling ? purchases?.find((purchase) => purchase.id === labelling) : undefined;
  const reload = () => (reloadSuppliers(), reloadPurchases());

  if (user.id && !isAdmin) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <ErrorNote message="المشتريات والموردين لأمين المخزن أو المدير." />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="المشتريات والموردين"
        description="سجّل فاتورة المورد: البضاعة بتدخل المخزن، والتكلفة بتتحسب بالمتوسط، والباقي بيتسجّل عليك."
        actions={
          <>
            <Button onClick={() => setAdding(true)}>مورد جديد</Button>
            <Button variant="primary" disabled={!suppliers?.length} onClick={() => setReceiving(true)}>
              <Plus className="size-4" aria-hidden />
              فاتورة شراء
            </Button>
          </>
        }
      />

      <StatGrid>
        <StatCard icon={Factory} accent label="الموردين" value={num(suppliers?.length ?? 0)} footer={`${num(purchases?.length ?? 0)} فاتورة شراء`} />
        <StatCard icon={PackagePlus} label="مشتريات الشهر ده" value={egp(sum((purchases ?? []).filter((purchase) => new Date(purchase.createdAt) >= new Date(new Date().getFullYear(), new Date().getMonth(), 1)), (purchase) => Number(purchase.total)))} footer="بسعر التكلفة" />
        <StatCard icon={Shirt} label="قطع دخلت المخزن" value={num(sum(purchases ?? [], (purchase) => sum(purchase.items, (item) => item.quantity - item.returnedQty)))} footer="من كل فواتير الشراء" />
        <StatCard icon={Wallet} tone={sum(suppliers ?? [], (supplier) => supplier.balance) > 0 ? 'alert' : undefined} label="باقي عليك للموردين" value={egp(sum(suppliers ?? [], (supplier) => supplier.balance))} footer="آجل غير مدفوع" />
      </StatGrid>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <TableCard title="الموردين">
          {!suppliers ? (
            <Loading />
          ) : suppliers.length === 0 ? (
            <Empty title="لسه مفيش موردين" hint="ضيف المورد الأول وبعدها سجّل فواتير الشراء منه." action={<Button variant="primary" onClick={() => setAdding(true)}>مورد جديد</Button>} />
          ) : (
            <div className={cx(table.wrap, 'xl:max-h-[calc(100dvh-28.1rem)] xl:min-h-40 xl:overflow-y-auto [&_th]:sticky [&_th]:top-0 [&_th]:z-[1] [&_th]:bg-subtle')}>
              <table className={table.table}>
                <thead>
                  <tr className={table.headRow}>
                    <th scope="col" className={table.th}>المورد</th>
                    <th scope="col" className={table.th}>الباقي عليك</th>
                    <th scope="col" className={table.th}><span className="sr-only">كشف الحساب والسداد</span></th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((supplier) => (
                    <tr key={supplier.id} className="hover:bg-hover">
                      <td className={table.td}>
                        <span className="block font-medium text-ink">{supplier.name}</span>
                        <span className="text-[13px] text-muted">
                          <span className="num">{num(supplier.invoices)}</span> فاتورة، <span className="num">{egp(supplier.bought)}</span>
                        </span>
                      </td>
                      <td className={table.td}>
                        {supplier.balance > 0 ? <span className="num font-medium text-selvedge">{egp(supplier.balance)}</span> : supplier.balance < 0 ? <Badge tone="denim">ليك {egp(-supplier.balance)}</Badge> : <Badge tone="ok">خالص</Badge>}
                      </td>
                      <td className={cx(table.td, 'text-end whitespace-nowrap')}>
                        <Button size="sm" variant="quiet" aria-label={`تعديل ${supplier.name}`} onClick={() => setEditing(supplier)}>
                          <Pencil className="size-4" aria-hidden />
                        </Button>
                        <Button size="sm" variant="quiet" onClick={() => setStatement(supplier)}>
                          <FileText className="size-4" aria-hidden />
                          كشف حساب
                        </Button>
                        <Button size="sm" disabled={supplier.balance <= 0} onClick={() => setPaying(supplier)}>
                          سداد
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TableCard>

        <TableCard title="فواتير الشراء">
          {!purchases ? (
            <Loading />
          ) : purchases.length === 0 ? (
            <Empty title="لسه مفيش فواتير شراء" hint="سجّل أول فاتورة من زرار «فاتورة شراء»." />
          ) : (
            <div className={cx(table.wrap, 'xl:max-h-[calc(100dvh-28.1rem)] xl:min-h-40 xl:overflow-y-auto [&_th]:sticky [&_th]:top-0 [&_th]:z-[1] [&_th]:bg-subtle')}>
              <table className={cx(table.table, 'min-w-[640px]')}>
                <thead>
                  <tr className={table.headRow}>
                    <th scope="col" className={table.th}>الفاتورة</th>
                    <th scope="col" className={table.th}>المورد</th>
                    <th scope="col" className={table.th}>الأصناف</th>
                    <th scope="col" className={table.th}>الحالة</th>
                    <th scope="col" className={cx(table.th, 'text-end')}>الإجمالي</th>
                    <th scope="col" className={table.th}><span className="sr-only">تيكت ومرتجع</span></th>
                  </tr>
                </thead>
                <tbody>
                  {purchases.map((purchase) => {
                    const owed = Number(purchase.total) - Number(purchase.returned) - Number(purchase.paid);
                    return (
                      <tr key={purchase.id} className="hover:bg-hover">
                        <td className={table.td}>
                          <span dir="ltr" className="num block font-medium text-ink">P-{String(purchase.seq).padStart(4, '0')}</span>
                          <span className="num text-[13px] text-muted">{formatDate(purchase.createdAt)}</span>
                        </td>
                        <td className={cx(table.td, 'text-body')}>{purchase.supplier.name}</td>
                        <td className={cx(table.td, 'max-w-[14rem]')}>
                          <span className="block truncate text-body">{[...new Set(purchase.items.map((item) => item.variant.product.name))].join('، ')}</span>
                          <span className="num text-[13px] text-muted">{num(sum(purchase.items, (item) => item.quantity))} قطعة</span>
                        </td>
                        <td className={table.td}>
                          {owed > 0 ? <Badge tone="warn">آجل {egp(owed)}</Badge> : <Badge tone="ok">مدفوعة</Badge>}
                          {Number(purchase.returned) > 0 && <span className="mt-1 block text-[13px] text-muted">مرتجع {egp(purchase.returned)}</span>}
                        </td>
                        <td className={cx(table.td, 'num text-end font-medium whitespace-nowrap text-ink')}>{egp(purchase.total)}</td>
                        <td className={cx(table.td, 'text-end whitespace-nowrap')}>
                          <Button size="sm" variant="quiet" onClick={() => setLabelling(purchase.id)}>
                            <Tags className="size-4" aria-hidden />
                            تيكت
                          </Button>
                          <Button size="sm" variant="quiet" onClick={() => setReturning(purchase)}>
                            مرتجع
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TableCard>
      </div>

      {adding && <SupplierModal onClose={() => setAdding(false)} onDone={() => (setAdding(false), reload())} />}
      {editing && <SupplierModal supplier={editing} onClose={() => setEditing(null)} onDone={() => (setEditing(null), reload())} />}
      {statement && (
        <StatementModal
          name={statement.name}
          path={`/suppliers/${statement.id}/statement`}
          exportPath={`/export/supplier-statement.xlsx?id=${statement.id}`}
          debitLabel="مشتريات"
          creditLabel="سداد ومرتجع"
          owedLabel="الباقي عليك"
          onClose={() => setStatement(null)}
        />
      )}
      {returning && <PurchaseReturnModal purchase={returning} onClose={() => setReturning(null)} onDone={() => (setReturning(null), reload())} />}
      {paying && <PaymentModal supplier={paying} onClose={() => setPaying(null)} onDone={() => (setPaying(null), reload())} />}
      {receiving && suppliers && (
        <PurchaseModal
          suppliers={suppliers}
          onClose={() => setReceiving(false)}
          onDone={(purchaseId) => {
            setReceiving(false);
            reload();
            // Straight to the tags: the pieces that just arrived have nothing on them yet.
            setLabelling(purchaseId);
          }}
        />
      )}
      {labelled && <PurchaseLabelsModal purchase={labelled} onClose={() => setLabelling(null)} />}
    </div>
  );
}

function SupplierModal({ supplier, onClose, onDone }: { supplier?: Supplier; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', notes: supplier?.notes ?? '', openingBalance: supplier?.openingBalance ? String(supplier.openingBalance) : '' });
  const save = () =>
    run(
      () => api(supplier ? `/suppliers/${supplier.id}` : '/suppliers', { method: supplier ? 'PATCH' : 'POST', body: { name: form.name, phone: form.phone, notes: form.notes, openingBalance: Number(form.openingBalance) || 0 } }),
      supplier ? 'اتحفظت بيانات المورد' : 'اتضاف المورد',
    );
  return (
    <Modal
      title={supplier ? `تعديل ${supplier.name}` : 'مورد جديد'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={form.name.trim().length < 2} onClick={async () => (await save()) && onDone()}>
            {supplier ? 'حفظ' : 'أضف المورد'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="اسم المورد أو المصنع">
          <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <Field label="الموبايل">
          <Input dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        </Field>
        <Field label="الرصيد الافتتاحي" hint="اللي كان عليك للمورد قبل ما تبدأ تسجّل على السيستم. سيبه فاضي لو مفيش.">
          <Input type="number" dir="ltr" value={form.openingBalance} onChange={(event) => setForm({ ...form, openingBalance: event.target.value })} />
        </Field>
        <Field label="ملاحظات">
          <Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function PaymentModal({ supplier, onClose, onDone }: { supplier: Supplier; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [amount, setAmount] = useState(String(supplier.balance));
  const [note, setNote] = useState('');
  const [source, setSource] = useState('');
  const [paidAt, setPaidAt] = useState(todayIso());
  const value = Number(amount);
  return (
    <Modal
      title={`سداد لـ ${supplier.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!(value > 0) || value > supplier.balance}
            onClick={async () => (await run(() => api(`/suppliers/${supplier.id}/payments`, { body: { amount: value, note: note || undefined, paidAt, ...sourceOf(source) } }), 'اتسجّل السداد')) && onDone()}
          >
            سجّل السداد
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-tag bg-canvas px-3 py-2">
          الباقي عليك: <span className="num font-semibold">{egp(supplier.balance)}</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="المبلغ المدفوع">
            <Input type="number" min={0} max={supplier.balance} dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <Field label="تاريخ السداد">
            <Input type="date" dir="ltr" max={todayIso()} value={paidAt} onChange={(event) => setPaidAt(event.target.value)} />
          </Field>
        </div>
        <Field label="الفلوس طلعت منين" hint="لو اخترت حساب، المبلغ بيتخصم منه ويظهر في حركته.">
          <SourceSelect value={source} onChange={setSource} />
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Input placeholder="مثلاً: تحويل بنكي" value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

interface Batch {
  product: Product;
  unitCost: string;
  quantities: Record<string, number | undefined>;
}

function PurchaseModal({ suppliers, onClose, onDone }: { suppliers: Supplier[]; onClose: () => void; onDone: (purchaseId: string) => void }) {
  const { busy, run } = useAction();
  const [supplierId, setSupplierId] = useState(suppliers[0].id);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [paid, setPaid] = useState('');
  const [source, setSource] = useState('');
  const [searching, setSearching] = useState(false);

  const update = (productId: string, patch: Partial<Batch>) =>
    setBatches((current) => current.map((batch) => (batch.product.id === productId ? { ...batch, ...patch } : batch)));

  const items = batches.flatMap((batch) =>
    batch.product.variants.flatMap((variant) => {
      const quantity = batch.quantities[cellKey(variant.color, variant.size)] ?? 0;
      return quantity > 0 ? [{ variantId: variant.id, quantity, unitCost: Number(batch.unitCost) || 0 }] : [];
    }),
  );
  const total = sum(items, (item) => item.quantity * item.unitCost);
  const paidValue = paid === '' ? total : Number(paid);
  const valid = items.length > 0 && batches.every((batch) => Number(batch.unitCost) > 0) && paidValue <= total;

  async function save() {
    const saved = await run(
      () => api<{ id: string }>('/purchases', { body: { supplierId, invoiceNo: invoiceNo || undefined, paid: paidValue, ...(paidValue > 0 ? sourceOf(source) : {}), items } }),
      'اتسجّلت فاتورة الشراء ودخلت البضاعة المخزن',
    );
    if (saved) onDone(saved.id);
  }

  if (searching) {
    return (
      <ProductPicker
        title="الموديل اللي وصل"
        onClose={() => setSearching(false)}
        onPick={(product) => {
          setSearching(false);
          if (!batches.some((batch) => batch.product.id === product.id)) {
            setBatches([...batches, { product, unitCost: product.costPrice ? String(Number(product.costPrice)) : '', quantities: {} }]);
          }
        }}
      />
    );
  }

  return (
    <Modal
      title="فاتورة شراء"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="me-auto self-center text-sm text-muted">
            {items.length > 0 && (
              <>
                <span className="num">{num(sum(items, (item) => item.quantity))}</span> قطعة — الإجمالي <span className="num font-semibold text-ink">{egp(total)}</span>
              </>
            )}
          </span>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!valid} onClick={save}>
            سجّل الفاتورة
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="المورد">
          <Select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="رقم فاتورة المورد">
          <Input dir="ltr" value={invoiceNo} onChange={(event) => setInvoiceNo(event.target.value)} />
        </Field>
        <Field label="دفعت دلوقتي" hint="سيبها فاضية لو دفعت الفاتورة كلها.">
          <Input type="number" min={0} dir="ltr" placeholder={String(total)} value={paid} onChange={(event) => setPaid(event.target.value)} />
        </Field>
        <Field label="الفلوس طلعت منين">
          <SourceSelect value={source} onChange={setSource} />
        </Field>
      </div>

      {batches.map((batch) => {
        const matrix = matrixFromVariants(batch.product.variants);
        const missing = new Set(
          matrix.colors.flatMap((color) => matrix.sizes.map((size) => cellKey(color.name, size))).filter((key) => matrix.values[key] === undefined),
        );
        return (
          <section key={batch.product.id} className="mt-5 rounded-tag border border-line p-4">
            <div className="mb-3 flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-semibold">{batch.product.name}</h3>
                <p className="num text-sm text-muted">{batch.product.modelCode}</p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                تكلفة القطعة
                <Input type="number" min={0} dir="ltr" value={batch.unitCost} onChange={(event) => update(batch.product.id, { unitCost: event.target.value })} className="w-24" />
              </label>
              <button type="button" aria-label={`شيل ${batch.product.name}`} onClick={() => setBatches(batches.filter((other) => other !== batch))} className="p-2 text-muted hover:text-selvedge">
                <Trash2 className="size-4" />
              </button>
            </div>
            <VariantMatrix
              colors={matrix.colors}
              sizes={matrix.sizes}
              values={batch.quantities}
              disabledKeys={missing}
              onChange={(key, quantity) => update(batch.product.id, { quantities: { ...batch.quantities, [key]: quantity } })}
            />
          </section>
        );
      })}

      <Button className="mt-4" onClick={() => setSearching(true)}>
        <Plus className="size-4" aria-hidden />
        {batches.length === 0 ? 'اختار الموديل اللي وصل' : 'موديل كمان'}
      </Button>
      {batches.length === 0 && <p className="mt-2 text-sm text-muted">لو الموديل جديد خالص، ضيفه الأول من «الموديلات والجرد» بكميات صفر.</p>}
    </Modal>
  );
}

/** Barcode tags for what came on one supplier invoice: one per piece still in the shop. */
function PurchaseLabelsModal({ purchase, onClose }: { purchase: Purchase; onClose: () => void }) {
  const lines = purchase.items
    .filter((item) => item.quantity > item.returnedQty)
    .map((item) => ({ id: item.id, product: item.variant.product, variant: item.variant }));
  const arrived = new Map(purchase.items.map((item) => [item.id, item.quantity - item.returnedQty]));
  return (
    <Modal title={`تيكت بضاعة فاتورة P-${String(purchase.seq).padStart(4, '0')}`} onClose={onClose} wide footer={<Button onClick={onClose}>إغلاق</Button>}>
      {lines.length === 0 ? (
        <Empty title="كل قطع الفاتورة دي رجعت للمورد" />
      ) : (
        <>
          <p className="mb-3 text-muted">تيكت لكل قطعة دخلت من {purchase.supplier.name}. الزق التيكت على القطعة قبل ما تتحط في المحل عشان تتمسح في البيع والجرد.</p>
          <LabelRun
            showModel
            lines={lines}
            presets={[
              { label: 'تيكت لكل قطعة وصلت', pick: (line) => arrived.get(line.id) ?? 0 },
              { label: 'واحد لكل مقاس', pick: () => 1 },
            ]}
          />
        </>
      )}
    </Modal>
  );
}

/** Send pieces from a supplier invoice back: they leave the shelf and come off what is owed. */
function PurchaseReturnModal({ purchase, onClose, onDone }: { purchase: Purchase; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
  const value = sum(items, (entry) => entry.quantity * Number(purchase.items.find((item) => item.id === entry.itemId)?.unitCost ?? 0));
  const returnable = purchase.items.filter((item) => item.quantity > item.returnedQty);

  return (
    <Modal
      title={`مرتجع لـ ${purchase.supplier.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={items.length === 0} onClick={async () => (await run(() => api(`/purchases/${purchase.id}/return`, { body: { items } }), 'اتسجّل المرتجع للمورد')) && onDone()}>
            {value > 0 ? `رجّع بقيمة ${egp(value)}` : 'رجّع للمورد'}
          </Button>
        </>
      }
    >
      {returnable.length === 0 ? (
        <Empty title="كل قطع الفاتورة دي رجعت" />
      ) : (
        <>
          <p className="mb-2 text-muted">القطع هتخرج من المخزن، وقيمتها هتتخصم من اللي عليك للمورد.</p>
          <ul className="divide-y divide-line">
            {returnable.map((item) => {
              const max = item.quantity - item.returnedQty;
              return (
                <li key={item.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{item.variant.product.name}</p>
                    <p className="text-sm text-muted">
                      {item.variant.color} / <span className="num">{item.variant.size}</span> — التكلفة <span className="num">{num(item.unitCost)}</span>
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-muted">
                    <Input
                      type="number"
                      min={0}
                      max={max}
                      dir="ltr"
                      aria-label={`الكمية الراجعة من ${item.variant.product.name}`}
                      value={quantities[item.id] ?? 0}
                      onChange={(event) => setQuantities({ ...quantities, [item.id]: Math.min(max, Math.max(0, Math.floor(Number(event.target.value) || 0))) })}
                      className="w-16 text-center"
                    />
                    من <span className="num">{max}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}
