'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Boxes, Download, PackageX, Plus, ScanBarcode, Shirt, Upload, Wallet } from 'lucide-react';
import { ApiError, api, download, fetcher, uploadFile } from '@/lib/api';
import { egp, formatDateTime, num, priceNow, sum } from '@/lib/format';
import type { Product, StoreSettings } from '@/lib/types';
import { PieceGrid, piecesOf, type Quantities } from '@/components/pieces';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, SearchField, Select, StatCard, StatGrid, Swatch, TableCard, cx, table, useAction } from '@/components/ui';
import { matrixFromVariants } from '@/components/matrix';
import { MatrixEditor, matrixCells, type MatrixState } from '@/components/matrix-editor';
import { ProductVisual } from '@/components/product-tile';
import { useUser, useCan } from '@/components/shell';
import { LabelPrinter } from '@/components/labels';
import { ImagePicker } from '@/components/image-picker';

export default function ProductsPage() {
  const user = useUser();
  const isAdmin = user.capabilities.includes('catalog');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Arriving from search with ?q=CODE starts filtered on that model.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('q');
    if (wanted) setQuery(wanted);
  }, []);
  const [importing, setImporting] = useState(false);
  const { run: runExport, busy: exporting } = useAction();
  const [brand, setBrand] = useState('');
  const [season, setSeason] = useState('');
  const { data: facets, mutate: reloadFacets } = useSWR<{ brands: string[]; seasons: string[] }>('/products/facets', fetcher);
  const { data: store } = useSWR<StoreSettings>('/settings/store', fetcher);
  const lowAt = (product: Product) => product.reorderLevel ?? store?.lowStockThreshold ?? 2;
  const { data: products, mutate: reloadProducts } = useSWR<Product[]>(`/products?q=${encodeURIComponent(query.trim())}&brand=${encodeURIComponent(brand)}&season=${encodeURIComponent(season)}`, fetcher, {
    keepPreviousData: true,
  });
  const mutate = () => (reloadFacets(), reloadProducts());
  const open = products?.find((product) => product.id === openId);

  const list = products ?? [];
  // Filter values: «s:قمصان» is a whole section, «c:قمصان كتان» one classification.
  const sectionOf = (product: Product) => product.category?.parent?.name ?? product.category?.name ?? '';
  const sections = [...new Set(list.map(sectionOf).filter(Boolean))].map((name) => ({
    name,
    kinds: [...new Set(list.filter((product) => sectionOf(product) === name && product.category?.name !== name).map((product) => product.category!.name))],
  }));
  const [category, setCategory] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');
  const shown = list.filter((product) => {
    if (category.startsWith('s:') && sectionOf(product) !== category.slice(2)) return false;
    if (category.startsWith('c:') && product.category?.name !== category.slice(2)) return false;
    if (stockFilter === 'out') return product.variants.some((variant) => variant.quantity <= 0);
    if (stockFilter === 'low') return product.variants.some((variant) => variant.quantity > 0 && variant.quantity <= lowAt(product));
    return true;
  });
  const pieces = sum(list, (product) => sum(product.variants, (variant) => Math.max(0, variant.quantity)));
  const outCount = sum(list, (product) => product.variants.filter((variant) => variant.quantity <= 0).length);
  const value = sum(list, (product) => sum(product.variants, (variant) => Math.max(0, variant.quantity)) * priceNow(product));

  return (
    <div className="mx-auto max-w-[96rem] px-4 pb-6 lg:px-0">
      <PageHeader
        title="الموديلات والجرد"
        description="كل موديل له كود واحد، وتحته ألوانه ومقاساته وكمية كل قطعة."
        actions={
          isAdmin && (
            <>
              <Link href="/stocktake" className="inline-flex h-10 items-center gap-2 rounded-tag border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-subtle">
                <ScanBarcode className="size-4" aria-hidden />
                جرد بالسكانر
              </Link>
              <Button busy={exporting} onClick={() => runExport(() => download('/export/products.xlsx', 'vero-products.xlsx'))}>
                <Download className="size-4" aria-hidden />
                تصدير
              </Button>
              <Button onClick={() => setImporting(true)}>
                <Upload className="size-4" aria-hidden />
                استيراد
              </Button>
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                موديل جديد
              </Button>
            </>
          )
        }
      />

      <StatGrid>
        <StatCard icon={Shirt} accent label="الموديلات" value={num(list.length)} footer={`${num(sum(list, (product) => product.variants.length))} لون ومقاس`} />
        <StatCard icon={Boxes} label="قطع في المخزن" value={num(pieces)} footer="كل الألوان والمقاسات" />
        <StatCard icon={PackageX} tone={outCount ? 'alert' : undefined} label="مقاسات خلصت" value={num(outCount)} footer="محتاجة طلبية من المورد" />
        <StatCard icon={Wallet} label="قيمة المخزن بسعر البيع" value={egp(Math.round(value))} footer="تقديري" />
      </StatGrid>

      <TableCard
        title="كل الموديلات"
        tools={
          <>
            <SearchField value={query} onChange={setQuery} placeholder="اسم الموديل أو الكود أو الباركود" label="ابحث في الموديلات" className="w-full sm:w-72" />
            <Select aria-label="القسم" value={category} onChange={(event) => setCategory(event.target.value)} className="w-auto! pe-9 font-medium">
              <option value="">كل الأقسام</option>
              {sections.map((section) =>
                section.kinds.length ? (
                  <optgroup key={section.name} label={section.name}>
                    <option value={`s:${section.name}`}>كل {section.name}</option>
                    {section.kinds.map((kind) => (
                      <option key={kind} value={`c:${kind}`}>
                        {kind}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  <option key={section.name} value={`s:${section.name}`}>
                    {section.name}
                  </option>
                ),
              )}
            </Select>
            {(facets?.brands.length ?? 0) > 0 && (
              <Select aria-label="الماركة" value={brand} onChange={(event) => setBrand(event.target.value)} className="w-auto! pe-9 font-medium">
                <option value="">كل الماركات</option>
                {facets!.brands.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
            {(facets?.seasons.length ?? 0) > 0 && (
              <Select aria-label="الموسم" value={season} onChange={(event) => setSeason(event.target.value)} className="w-auto! pe-9 font-medium">
                <option value="">كل المواسم</option>
                {facets!.seasons.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
            <Select aria-label="المخزون" value={stockFilter} onChange={(event) => setStockFilter(event.target.value as 'all' | 'low' | 'out')} className="w-auto! pe-9 font-medium">
              <option value="all">كل المخزون</option>
              <option value="low">فيه مقاس قرب يخلص</option>
              <option value="out">فيه مقاس خلص</option>
            </Select>
          </>
        }
      >
        {!products ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Empty
            title={query || category || stockFilter !== 'all' ? 'مفيش موديل بالبحث ده' : 'لسه مفيش موديلات'}
            hint={query ? undefined : 'ضيف أول موديل بكوده، وبعدها حدّد ألوانه ومقاساته وكمياته في جدول واحد.'}
            action={!query && !list.length && isAdmin && <Button variant="primary" onClick={() => setCreating(true)}>موديل جديد</Button>}
          />
        ) : (
          <div className={cx(table.wrap, 'max-h-[calc(100dvh-29.5rem)] min-h-72 overflow-y-auto [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-subtle')}>
            <table className={cx(table.table, 'min-w-[860px]')}>
              <thead>
                <tr className={table.headRow}>
                  <th scope="col" className={table.th}>الموديل</th>
                  <th scope="col" className={table.th}>القسم</th>
                  <th scope="col" className={table.th}>الألوان</th>
                  <th scope="col" className={table.th}>المقاسات</th>
                  <th scope="col" className={table.th}>المخزون</th>
                  <th scope="col" className={table.th}>الموقع</th>
                  <th scope="col" className={cx(table.th, 'text-end')}>السعر</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((product) => {
                  const matrix = matrixFromVariants(product.variants);
                  const stock = sum(product.variants, (variant) => variant.quantity);
                  const soldOut = product.variants.filter((variant) => variant.quantity <= 0).length;
                  return (
                    <tr key={product.id} className={table.row} onClick={() => setOpenId(product.id)}>
                      <td className={table.td}>
                        <button type="button" onClick={() => setOpenId(product.id)} className="flex items-center gap-3 text-start">
                          <ProductVisual product={product} className="size-11 shrink-0 overflow-hidden rounded-[10px]" />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-ink">{product.name}</span>
                            <span dir="ltr" className="num block text-end text-[13px] text-muted">{product.modelCode}</span>
                          </span>
                        </button>
                      </td>
                      <td className={cx(table.td, 'text-body')}>
                        {product.category?.parent && <span className="text-muted">{product.category.parent.name} / </span>}
                        {product.category?.name ?? '—'}
                      </td>
                      <td className={table.td}>
                        <span className="flex items-center gap-1" aria-label={`${matrix.colors.length} ألوان`}>
                          {matrix.colors.map((color) => (
                            <Swatch key={color.name} hex={color.hex} size={16} />
                          ))}
                        </span>
                      </td>
                      <td className={cx(table.td, 'num whitespace-nowrap text-body')} dir="ltr">
                        {matrix.sizes.join(' · ')}
                      </td>
                      <td className={table.td}>
                        <span className={cx('num block font-medium', stock === 0 ? 'text-selvedge' : 'text-ink')}>{num(stock)} قطعة</span>
                        {soldOut > 0 && <span className="text-[13px] text-selvedge">{soldOut} مقاس خلص</span>}
                      </td>
                      <td className={table.td}>{product.wooId ? <Badge tone="ok">منشور</Badge> : <Badge>مش على الموقع</Badge>}</td>
                      <td className={cx(table.td, 'num text-end whitespace-nowrap')}>
                        <span className="font-medium text-ink">{egp(priceNow(product))}</span>
                        {product.salePrice && <s className="block text-[13px] text-muted">{num(product.price)}</s>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </TableCard>

      {creating && (
        <NewModelModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            mutate();
          }}
        />
      )}
      {importing && <ImportModal onClose={() => setImporting(false)} onDone={() => mutate()} />}
      {open && <ModelModal product={open} canEdit={isAdmin} onClose={() => setOpenId(null)} onSaved={() => mutate()} />}
    </div>
  );
}

function NewModelModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const seesCost = useCan('cost');
  const { busy, run } = useAction();
  const { data: categories } = useSWR<CategoryRow[]>('/categories', fetcher);
  const { data: facets } = useSWR<{ brands: string[]; seasons: string[] }>('/products/facets', fetcher);
  const [form, setForm] = useState({ modelCode: '', name: '', section: '', category: '', price: '', costPrice: '', brand: '', season: '', reorderLevel: '' });
  const [images, setImages] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<MatrixState>({ colors: [], sizes: [], values: {} });
  const cells = matrixCells(matrix);
  const ready = form.modelCode.trim().length >= 2 && form.name.trim().length >= 2 && Number(form.price) > 0 && cells.length > 0;

  async function save() {
    const saved = await run(
      () =>
        api('/products', {
          body: {
            modelCode: form.modelCode.trim(),
            name: form.name,
            category: form.category || null,
            section: form.section || null,
            price: Number(form.price),
            costPrice: form.costPrice ? Number(form.costPrice) : null,
            brand: form.brand || null,
            season: form.season || null,
            reorderLevel: form.reorderLevel === '' ? null : Number(form.reorderLevel),
            images,
            cells,
          },
        }),
      'اتحفظ الموديل',
    );
    if (saved) onSaved();
  }

  return (
    <Modal
      title="موديل جديد"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="me-auto self-center text-sm text-muted">
            {cells.length > 0 && `${cells.length} قطعة مختلفة — ${num(sum(cells, (cell) => cell.quantity))} في المخزن`}
          </span>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!ready} onClick={save}>
            حفظ الموديل
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="كود الموديل" hint="كود واحد للموديل كله. كود كل لون ومقاس بيتولّد منه.">
          <Input dir="ltr" placeholder="VR-1011" value={form.modelCode} onChange={(event) => setForm({ ...form, modelCode: event.target.value })} />
        </Field>
        <Field label="اسم الموديل">
          <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <CategoryFields id="new" categories={categories} section={form.section} category={form.category} onChange={(next) => setForm({ ...form, ...next })} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="سعر البيع">
            <Input type="number" min={0} dir="ltr" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
          </Field>
          {seesCost && (
            <Field label="التكلفة">
              <Input type="number" min={0} dir="ltr" value={form.costPrice} onChange={(event) => setForm({ ...form, costPrice: event.target.value })} />
            </Field>
          )}
        </div>
        <Field label="الماركة">
          <Input list="new-brands" value={form.brand} onChange={(event) => setForm({ ...form, brand: event.target.value })} />
          <datalist id="new-brands">{facets?.brands.map((name) => <option key={name} value={name} />)}</datalist>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="الموسم">
            <Input list="new-seasons" placeholder="شتاء 2026" value={form.season} onChange={(event) => setForm({ ...form, season: event.target.value })} />
            <datalist id="new-seasons">{facets?.seasons.map((name) => <option key={name} value={name} />)}</datalist>
          </Field>
          <Field label="حد إعادة الطلب" hint="فاضي = حد المحل العام.">
            <Input type="number" min={0} dir="ltr" value={form.reorderLevel} onChange={(event) => setForm({ ...form, reorderLevel: event.target.value })} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <ImagePicker images={images} onChange={setImages} />
        </div>
      </div>
      <hr className="my-5 border-line" />
      <MatrixEditor state={matrix} onChange={setMatrix} />
    </Modal>
  );
}

interface Movement {
  id: string;
  delta: number;
  balance: number;
  reason: string;
  note: string | null;
  createdAt: string;
  variant: { color: string; size: string };
}

const reasonLabels: Record<string, string> = {
  INITIAL: 'رصيد أول المدة',
  ADJUSTMENT: 'جرد',
  SALE: 'بيع في المحل',
  SALE_RETURN: 'مرتجع محل',
  ONLINE_ORDER: 'طلب أونلاين',
  ONLINE_RETURN: 'مرتجع أونلاين',
  ONLINE_CANCEL: 'إلغاء طلب',
  WOO_IMPORT: 'استيراد من الموقع',
  PURCHASE: 'فاتورة شراء',
  PURCHASE_RETURN: 'مرتجع للمورد',
  STOCKTAKE: 'جرد بالسكانر',
  RESERVATION: 'حجز بعربون',
  RESERVATION_CANCEL: 'إلغاء حجز',
  DAMAGE: 'تالف',
  GIFT: 'هدية',
};

function ModelModal({ product, canEdit, onClose, onSaved }: { product: Product; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const initial = matrixFromVariants(product.variants);
  const [matrix, setMatrix] = useState<MatrixState>(initial);
  const [tab, setTab] = useState<'stock' | 'details' | 'labels' | 'writeoff' | 'log'>('stock');
  const { data: movements, mutate: reloadLog } = useSWR<Movement[]>(tab === 'log' ? `/products/${product.id}/movements` : null, fetcher);

  const cells = matrixCells(matrix);
  const changed = cells.filter((cell) => {
    const existing = product.variants.find((variant) => variant.color === cell.color && variant.size === cell.size);
    return !existing || existing.quantity !== cell.quantity;
  });

  async function save() {
    const saved = await run(() => api(`/products/${product.id}/matrix`, { method: 'PUT', body: { cells: changed } }), 'اتحفظ الجرد');
    if (saved) {
      onSaved();
      reloadLog();
    }
  }

  return (
    <Modal
      title={product.name}
      onClose={onClose}
      wide
      footer={
        canEdit && tab === 'stock' ? (
          <>
            <span className="me-auto self-center text-sm text-muted">{changed.length > 0 ? `${changed.length} خانة اتغيّرت` : 'مفيش تغييرات'}</span>
            <Button onClick={onClose}>إغلاق</Button>
            <Button variant="primary" busy={busy} disabled={changed.length === 0} onClick={save}>
              حفظ الجرد
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>إغلاق</Button>
        )
      }
    >
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="num text-sm text-muted">{product.modelCode}</span>
        <span className="num text-xl font-semibold">{egp(priceNow(product))}</span>
        {product.salePrice && <Badge tone="alert">عرض — كان {num(product.price)}</Badge>}
        {product.category?.parent && <Badge>{product.category.parent.name}</Badge>}
        {product.category && <Badge>{product.category.name}</Badge>}
        {product.brand && <Badge tone="denim">{product.brand}</Badge>}
        {product.season && <Badge>{product.season}</Badge>}
        {product.wooId ? (
          <Badge tone="ok">على الموقع{product.wooSyncedAt ? ` — آخر مزامنة ${formatDateTime(product.wooSyncedAt)}` : ''}</Badge>
        ) : (
          <Badge>مش على الموقع لسه</Badge>
        )}
        <div className="ms-auto flex gap-1" role="tablist">
          {([
            ['stock', 'الجرد'],
            ...(canEdit ? ([['details', 'البيانات والصور']] as const) : []),
            ['labels', 'تيكت الباركود'],
            ...(canEdit ? ([['writeoff', 'تالف وهدايا']] as const) : []),
            ['log', 'حركة المخزون'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cx('rounded-tag px-3 py-1.5 text-sm font-medium', tab === value ? 'bg-denim text-white' : 'text-body hover:bg-hover')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'stock' ? (
        canEdit ? (
          <MatrixEditor state={matrix} onChange={setMatrix} locked={{ colors: initial.colors.map((color) => color.name), sizes: initial.sizes }} />
        ) : (
          <ErrorNote message="تعديل الجرد لأمين المخزن أو المدير." />
        )
      ) : tab === 'details' ? (
        <ModelDetails product={product} onSaved={onSaved} />
      ) : tab === 'labels' ? (
        <LabelPrinter product={product} />
      ) : tab === 'writeoff' ? (
        <WriteOff product={product} onDone={() => (onSaved(), setTab('log'))} />
      ) : !movements ? (
        <Loading />
      ) : movements.length === 0 ? (
        <Empty title="مفيش حركة على الموديل ده" />
      ) : (
        <ul className="divide-y divide-line">
          {movements.map((movement) => (
            <li key={movement.id} className="flex items-center gap-4 py-2.5">
              <span className={cx('num w-12 text-lg font-semibold', movement.delta > 0 ? 'text-ok' : 'text-selvedge')}>
                {movement.delta > 0 ? `+${movement.delta}` : movement.delta}
              </span>
              <div className="min-w-0 flex-1">
                <p>{reasonLabels[movement.reason] ?? movement.reason}</p>
                <p className="text-sm text-muted">
                  {movement.variant.color} / <span className="num">{movement.variant.size}</span>
                </p>
              </div>
              <span className="text-sm text-muted">الرصيد <span className="num text-ink">{movement.balance}</span></span>
              <span className="num w-32 text-end text-sm text-muted">{formatDateTime(movement.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ModelDetails({ product, onSaved }: { product: Product; onSaved: () => void }) {
  const { busy, run } = useAction();
  const seesCost = useCan('cost');
  const { data: categories } = useSWR<CategoryRow[]>('/categories', fetcher);
  const [form, setForm] = useState({
    name: product.name,
    section: product.category?.parent?.name ?? (product.category ? product.category.name : ''),
    category: product.category?.parent ? product.category.name : '',
    price: String(Number(product.price)),
    salePrice: product.salePrice ? String(Number(product.salePrice)) : '',
    costPrice: product.costPrice ? String(Number(product.costPrice)) : '',
    webPrice: product.webPrice ? String(Number(product.webPrice)) : '',
    description: product.description ?? '',
    brand: product.brand ?? '',
    season: product.season ?? '',
    reorderLevel: product.reorderLevel === null || product.reorderLevel === undefined ? '' : String(product.reorderLevel),
  });
  const { data: facets } = useSWR<{ brands: string[]; seasons: string[] }>('/products/facets', fetcher);
  const [images, setImages] = useState(product.images);
  const valid = form.name.trim().length >= 2 && Number(form.price) > 0 && (form.salePrice === '' || (Number(form.salePrice) > 0 && Number(form.salePrice) < Number(form.price)));

  async function save() {
    const saved = await run(
      () =>
        api(`/products/${product.id}`, {
          method: 'PATCH',
          body: {
            name: form.name,
            category: form.category || null,
            section: form.section || null,
            price: Number(form.price),
            salePrice: form.salePrice ? Number(form.salePrice) : null,
            costPrice: form.costPrice ? Number(form.costPrice) : null,
            webPrice: form.webPrice ? Number(form.webPrice) : null,
            description: form.description || null,
            brand: form.brand || null,
            season: form.season || null,
            reorderLevel: form.reorderLevel === '' ? null : Number(form.reorderLevel),
            images,
          },
        }),
      'اتحفظت بيانات الموديل',
    );
    if (saved) onSaved();
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="اسم الموديل">
          <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <CategoryFields id="edit" categories={categories} section={form.section} category={form.category} onChange={(next) => setForm({ ...form, ...next })} />
        <Field label="سعر البيع" hint="السعر الجديد بيتبعت للموقع مع الحفظ.">
          <Input type="number" min={0} dir="ltr" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
        </Field>
        <Field label="سعر العرض" hint="سيبه فاضي لو مفيش عرض. لازم يكون أقل من سعر البيع، والسعر القديم بيظهر مشطوب.">
          <Input type="number" min={0} dir="ltr" value={form.salePrice} onChange={(event) => setForm({ ...form, salePrice: event.target.value })} />
        </Field>
        <Field label="سعر الموقع" hint="سيبه فاضي عشان الموقع يمشي بسعر المحل. لو اتكتب، الموقع بس هو اللي بيبيع بيه.">
          <Input type="number" min={0} dir="ltr" value={form.webPrice} onChange={(event) => setForm({ ...form, webPrice: event.target.value })} />
        </Field>
        {seesCost && (
          <Field label="التكلفة" hint="بتتحدّث لوحدها بالمتوسط مع كل فاتورة شراء.">
            <Input type="number" min={0} dir="ltr" value={form.costPrice} onChange={(event) => setForm({ ...form, costPrice: event.target.value })} />
          </Field>
        )}
        <Field label="الماركة">
          <Input list="edit-brands" value={form.brand} onChange={(event) => setForm({ ...form, brand: event.target.value })} />
          <datalist id="edit-brands">{facets?.brands.map((name) => <option key={name} value={name} />)}</datalist>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="الموسم">
            <Input list="edit-seasons" placeholder="شتاء 2026" value={form.season} onChange={(event) => setForm({ ...form, season: event.target.value })} />
            <datalist id="edit-seasons">{facets?.seasons.map((name) => <option key={name} value={name} />)}</datalist>
          </Field>
          <Field label="حد إعادة الطلب" hint="فاضي = حد المحل العام.">
            <Input type="number" min={0} dir="ltr" value={form.reorderLevel} onChange={(event) => setForm({ ...form, reorderLevel: event.target.value })} />
          </Field>
        </div>
      </div>
      <Field label="الوصف">
        <textarea
          rows={3}
          value={form.description}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
          className="w-full rounded-tag border border-line bg-surface px-3 py-2 focus:border-denim focus:outline-none focus:ring-2 focus:ring-denim/20"
        />
      </Field>
      <ImagePicker images={images} onChange={setImages} />
      <Button variant="primary" busy={busy} disabled={!valid} onClick={save}>
        حفظ بيانات الموديل
      </Button>
    </div>
  );
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<{ models: number; variants: number; adjusted: number } | null>(null);

  async function upload() {
    if (!file) return;
    setErrors([]);
    try {
      const summary = await uploadFile<{ models: number; variants: number; adjusted: number }>('/import/products', file, XLSX);
      setResult(summary);
      onDone();
    } catch (error) {
      const details = (error as { details?: string[] }).details;
      setErrors(details?.length ? details : [error instanceof ApiError ? error.message : 'تعذّر رفع الملف']);
    }
  }

  return (
    <Modal
      title="استيراد موديلات من Excel"
      onClose={onClose}
      footer={
        result ? (
          <Button variant="primary" onClick={onClose}>
            تمام
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>إلغاء</Button>
            <Button variant="primary" busy={busy} disabled={!file} onClick={() => run(upload)}>
              ارفع الملف
            </Button>
          </>
        )
      }
    >
      {result ? (
        <p className="rounded-tag bg-ok-soft px-4 py-3 text-ok">
          اتحفظ الملف: <span className="num">{num(result.models)}</span> موديل جديد، <span className="num">{num(result.variants)}</span> قطعة جديدة، و<span className="num">{num(result.adjusted)}</span> كمية اتعدّلت.
        </p>
      ) : (
        <div className="space-y-4">
          <p className="text-muted">كل صف قطعة واحدة: كود الموديل، اللون، المقاس، والكمية. الموديل الجديد محتاج اسم وسعر. القطعة الموجودة كميتها بتتبدّل باللي في الملف.</p>
          <Button variant="quiet" onClick={() => run(() => download('/export/products-template.xlsx', 'vero-import-template.xlsx'))}>
            <Download className="size-4" aria-hidden />
            نزّل النموذج الفاضي
          </Button>
          <input
            type="file"
            accept=".xlsx"
            aria-label="ملف Excel"
            onChange={(event) => (setFile(event.target.files?.[0] ?? null), setErrors([]))}
            className="block w-full rounded-tag border border-dashed border-line p-4 text-sm file:me-3 file:rounded-tag file:border-0 file:bg-denim-soft file:px-3 file:py-1.5 file:font-medium file:text-denim"
          />
          {errors.length > 0 && (
            <div role="alert" className="rounded-tag bg-selvedge-soft px-4 py-3 text-sm text-selvedge">
              <p className="font-medium">الملف فيه أخطاء ومتحفظش منه حاجة:</p>
              <ul className="mt-1 list-inside list-disc">
                {errors.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Take pieces off the shelf that will never be sold: damaged, or given away. They show in the profit report at cost. */
function WriteOff({ product, onDone }: { product: Product; onDone: () => void }) {
  const { busy, run } = useAction();
  const [reason, setReason] = useState<'DAMAGE' | 'GIFT'>('DAMAGE');
  const [note, setNote] = useState('');
  const [quantities, setQuantities] = useState<Quantities>({});
  const items = piecesOf(product, quantities);
  const pieces = sum(items, (item) => item.quantity);
  async function save() {
    if (await run(() => api(`/products/${product.id}/writeoff`, { body: { reason, note: note || undefined, items } }), `اتخصمت ${pieces} قطعة من المخزن`)) onDone();
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
        <Field label="السبب">
          <Select value={reason} onChange={(event) => setReason(event.target.value as 'DAMAGE' | 'GIFT')}>
            <option value="DAMAGE">تالف (عيب، قطع، بقعة)</option>
            <option value="GIFT">هدية أو عيّنة</option>
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Input placeholder="مثلاً: قطع في الكم" value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
      <PieceGrid product={product} quantities={quantities} onChange={setQuantities} />
      <div className="flex items-center gap-3">
        <Button variant="danger" busy={busy} disabled={pieces === 0} onClick={save}>
          اخصم {pieces > 0 ? num(pieces) : ''} قطعة من المخزن
        </Button>
        {pieces > 0 && product.costPrice && <span className="text-sm text-muted">بتكلفة <span className="num text-ink">{egp(pieces * Number(product.costPrice))}</span> هتظهر في تقرير الأرباح.</span>}
      </div>
    </div>
  );
}

interface CategoryRow {
  id: string;
  name: string;
  parent: { id: string; name: string } | null;
}

/** Section and classification, each with the names already in use offered as you type. */
function CategoryFields({
  id,
  categories,
  section,
  category,
  onChange,
}: {
  id: string;
  categories?: CategoryRow[];
  section: string;
  category: string;
  onChange: (next: { section?: string; category?: string }) => void;
}) {
  const sections = [...new Set((categories ?? []).map((row) => row.parent?.name ?? row.name))];
  const kinds = (categories ?? []).filter((row) => row.parent && (!section || row.parent.name === section));
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field label="القسم">
        <Input list={`${id}-sections`} placeholder="قمصان" value={section} onChange={(event) => onChange({ section: event.target.value })} />
        <datalist id={`${id}-sections`}>{sections.map((name) => <option key={name} value={name} />)}</datalist>
      </Field>
      <Field label="التصنيف">
        <Input list={`${id}-kinds`} placeholder="قمصان كتان" value={category} onChange={(event) => onChange({ category: event.target.value })} />
        <datalist id={`${id}-kinds`}>{kinds.map((row) => <option key={row.id} value={row.name} />)}</datalist>
      </Field>
    </div>
  );
}
