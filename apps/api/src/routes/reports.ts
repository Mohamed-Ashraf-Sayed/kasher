import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { money } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { getSetting } from '../lib/settings.js';
import { supplierBalance } from '../lib/ledger.js';
import { HttpError } from '../lib/http.js';

/** Reports beyond profit and loss: what sells, what the stock is worth, who is owed, what to reorder, commissions. */
export const reportsRouter = Router();
reportsRouter.use(requireAuth);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeOf = (query: unknown) => {
  const { from, to } = z.object({ from: day, to: day }).parse(query);
  return { gte: new Date(`${from}T00:00:00`), lt: new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) };
};

/** Shop sales in a period, cut five ways. Returned pieces are left out; invoice discounts are spread over the lines. */
reportsRouter.get('/reports/sales', requireCan('reports'), async (req, res) => {
  const range = rangeOf(req.query);
  const sales = await prisma.sale.findMany({
    where: { createdAt: range },
    include: {
      payments: true,
      seller: { select: { id: true, name: true } },
      items: { include: { variant: { select: { product: { select: { id: true, modelCode: true, brand: true, category: { select: { name: true } } } } } } } },
    },
  });
  type Bucket = { name: string; pieces: number; revenue: number; cost: number };
  const add = (map: Map<string, Bucket>, key: string, name: string, pieces: number, revenue: number, cost: number) => {
    const entry = map.get(key) ?? { name, pieces: 0, revenue: 0, cost: 0 };
    entry.pieces += pieces;
    entry.revenue += revenue;
    entry.cost += cost;
    map.set(key, entry);
  };
  const models = new Map<string, Bucket & { modelCode: string }>();
  const categories = new Map<string, Bucket>();
  const brands = new Map<string, Bucket>();
  const sellers = new Map<string, Bucket & { invoices: number }>();
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: 0, revenue: 0 }));
  const methods = new Map<string, { method: string; total: number; count: number }>();

  for (const sale of sales) {
    const gross = sale.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0);
    // What the customer really paid for each pound of list value, after discounts and points.
    const ratio = gross > 0 ? Number(sale.total) / gross : 0;
    let saleRevenue = 0;
    let saleCost = 0;
    let salePieces = 0;
    for (const item of sale.items) {
      const kept = item.quantity - item.returnedQty;
      if (kept <= 0) continue;
      const revenue = Number(item.unitPrice) * kept * ratio;
      const cost = Number(item.unitCost ?? 0) * kept;
      const product = item.variant.product;
      const model = models.get(product.id) ?? { name: item.name, modelCode: product.modelCode, pieces: 0, revenue: 0, cost: 0 };
      model.pieces += kept;
      model.revenue += revenue;
      model.cost += cost;
      models.set(product.id, model);
      add(categories, product.category?.name ?? '', product.category?.name ?? 'بدون قسم', kept, revenue, cost);
      add(brands, product.brand ?? '', product.brand ?? 'بدون ماركة', kept, revenue, cost);
      saleRevenue += revenue;
      saleCost += cost;
      salePieces += kept;
    }
    const sellerKey = sale.seller?.id ?? '';
    const seller = sellers.get(sellerKey) ?? { name: sale.seller?.name ?? 'غير محدد', pieces: 0, revenue: 0, cost: 0, invoices: 0 };
    seller.pieces += salePieces;
    seller.revenue += saleRevenue;
    seller.cost += saleCost;
    seller.invoices += 1;
    sellers.set(sellerKey, seller);
    const hour = hours[sale.createdAt.getHours()];
    hour.invoices += 1;
    hour.revenue += saleRevenue;
    for (const payment of sale.payments) {
      const entry = methods.get(payment.method) ?? { method: payment.method, total: 0, count: 0 };
      entry.total += Number(payment.amount);
      entry.count += 1;
      methods.set(payment.method, entry);
    }
  }
  const finish = <T extends Bucket>(map: Map<string, T>) =>
    [...map.values()]
      .map((entry) => ({ ...entry, revenue: money(entry.revenue), cost: money(entry.cost), profit: money(entry.revenue - entry.cost), margin: entry.revenue > 0 ? Math.round(((entry.revenue - entry.cost) / entry.revenue) * 100) : 0 }))
      .sort((a, b) => b.revenue - a.revenue);
  const all = finish(models);
  res.json({
    invoices: sales.length,
    pieces: all.reduce((sum, entry) => sum + entry.pieces, 0),
    revenue: money(all.reduce((sum, entry) => sum + entry.revenue, 0)),
    profit: money(all.reduce((sum, entry) => sum + entry.profit, 0)),
    models: all.slice(0, 50),
    categories: finish(categories),
    brands: finish(brands),
    sellers: finish(sellers),
    hours: hours.map((entry) => ({ ...entry, revenue: money(entry.revenue) })),
    methods: [...methods.values()].map((entry) => ({ ...entry, total: money(entry.total) })).sort((a, b) => b.total - a.total),
  });
});

/** What the stock on the shelves is worth, at cost and at selling price. */
reportsRouter.get('/reports/valuation', requireCan('reports'), async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { active: true },
    select: { id: true, name: true, modelCode: true, brand: true, season: true, price: true, salePrice: true, costPrice: true, category: { select: { name: true } }, variants: { select: { quantity: true } } },
  });
  let missingCost = 0;
  const rows = products
    .map((product) => {
      const pieces = product.variants.reduce((sum, variant) => sum + Math.max(0, variant.quantity), 0);
      if (pieces > 0 && product.costPrice === null) missingCost++;
      return {
        id: product.id,
        name: product.name,
        modelCode: product.modelCode,
        category: product.category?.name ?? null,
        brand: product.brand,
        season: product.season,
        pieces,
        cost: money(pieces * Number(product.costPrice ?? 0)),
        retail: money(pieces * Number(product.salePrice ?? product.price)),
      };
    })
    .filter((row) => row.pieces > 0)
    .sort((a, b) => b.cost - a.cost || b.retail - a.retail);
  const group = (key: 'category' | 'brand' | 'season', empty: string) => {
    const map = new Map<string, { name: string; pieces: number; cost: number; retail: number }>();
    for (const row of rows) {
      const name = row[key] ?? empty;
      const entry = map.get(name) ?? { name, pieces: 0, cost: 0, retail: 0 };
      entry.pieces += row.pieces;
      entry.cost = money(entry.cost + row.cost);
      entry.retail = money(entry.retail + row.retail);
      map.set(name, entry);
    }
    return [...map.values()].sort((a, b) => b.retail - a.retail);
  };
  res.json({
    pieces: rows.reduce((sum, row) => sum + row.pieces, 0),
    cost: money(rows.reduce((sum, row) => sum + row.cost, 0)),
    retail: money(rows.reduce((sum, row) => sum + row.retail, 0)),
    missingCost,
    byCategory: group('category', 'بدون قسم'),
    byBrand: group('brand', 'بدون ماركة'),
    bySeason: group('season', 'بدون موسم'),
    models: rows.slice(0, 100),
  });
});

/** What is owed to each supplier, by how old the unpaid invoices are. Payments settle the oldest invoices first. */
reportsRouter.get('/reports/supplier-aging', async (req, res) => {
  if (!can(req.user, 'reports') && !can(req.user, 'purchasing')) throw new HttpError(403, 'الصلاحية دي مش متاحة لحسابك');
  const suppliers = await prisma.supplier.findMany({ include: { purchases: { orderBy: { createdAt: 'desc' }, select: { total: true, createdAt: true } } } });
  const now = Date.now();
  const rows: { id: string; name: string; phone: string | null; balance: number; d30: number; d60: number; d90: number; older: number }[] = [];
  for (const supplier of suppliers) {
    let left = await supplierBalance(prisma, supplier.id);
    const balance = left;
    const buckets = { d30: 0, d60: 0, d90: 0, older: 0 };
    // Whatever is still owed belongs to the newest invoices; walk back from them.
    for (const purchase of supplier.purchases) {
      if (left <= 0) break;
      const part = Math.min(left, Number(purchase.total));
      const age = (now - purchase.createdAt.getTime()) / 86_400_000;
      buckets[age <= 30 ? 'd30' : age <= 60 ? 'd60' : age <= 90 ? 'd90' : 'older'] += part;
      left = money(left - part);
    }
    // Anything beyond the invoices is the balance brought in when the system started.
    if (left > 0) buckets.older += left;
    if (balance !== 0) rows.push({ id: supplier.id, name: supplier.name, phone: supplier.phone, balance, d30: money(buckets.d30), d60: money(buckets.d60), d90: money(buckets.d90), older: money(buckets.older) });
  }
  rows.sort((a, b) => b.balance - a.balance);
  const sum = (key: 'balance' | 'd30' | 'd60' | 'd90' | 'older') => money(rows.reduce((total, row) => total + row[key], 0));
  res.json({ rows, totals: { balance: sum('balance'), d30: sum('d30'), d60: sum('d60'), d90: sum('d90'), older: sum('older') } });
});

/** Pieces at or under their reorder level, grouped by model, with the supplier they last came from. */
reportsRouter.get('/reports/reorder', async (req, res) => {
  if (!can(req.user, 'reports') && !can(req.user, 'purchasing') && !can(req.user, 'catalog')) throw new HttpError(403, 'الصلاحية دي مش متاحة لحسابك');
  const { lowStockThreshold } = await getSetting('store');
  const products = await prisma.product.findMany({
    where: { active: true },
    select: { id: true, name: true, modelCode: true, brand: true, season: true, reorderLevel: true, images: true, variants: { select: { id: true, color: true, size: true, sku: true, quantity: true }, orderBy: [{ color: 'asc' }, { createdAt: 'asc' }] } },
  });
  const low = products
    .map((product) => {
      const level = product.reorderLevel ?? lowStockThreshold;
      return { ...product, level, variants: product.variants.filter((variant) => variant.quantity <= level) };
    })
    .filter((product) => product.variants.length > 0);
  const lastPurchases = await prisma.purchaseItem.findMany({
    where: { variant: { productId: { in: low.map((product) => product.id) } } },
    orderBy: { purchase: { createdAt: 'desc' } },
    select: { unitCost: true, variant: { select: { productId: true } }, purchase: { select: { createdAt: true, supplier: { select: { id: true, name: true } } } } },
  });
  res.json(
    low
      .map(({ images, ...product }) => {
        const last = lastPurchases.find((item) => item.variant.productId === product.id);
        return {
          ...product,
          image: images[0] ?? null,
          short: product.variants.reduce((sum, variant) => sum + Math.max(0, product.level - variant.quantity + 1), 0),
          supplier: last?.purchase.supplier ?? null,
          lastCost: last && can(req.user, 'cost') ? Number(last.unitCost) : null,
          lastBought: last?.purchase.createdAt ?? null,
        };
      })
      .sort((a, b) => b.variants.length - a.variants.length),
  );
});

/** Each seller's sales net of returns in a period, and the commission they earned at their percentage. */
reportsRouter.get('/reports/commissions', requireCan('reports'), async (req, res) => {
  const range = rangeOf(req.query);
  const [users, sales, returns] = await Promise.all([
    prisma.user.findMany({ select: { id: true, name: true, role: true, commissionPercent: true, active: true } }),
    prisma.sale.groupBy({ by: ['sellerId'], where: { createdAt: range }, _sum: { total: true }, _count: true }),
    prisma.saleReturn.findMany({ where: { createdAt: range }, select: { amount: true, sale: { select: { sellerId: true } } } }),
  ]);
  const rows = users
    .map((user) => {
      const sold = sales.find((row) => row.sellerId === user.id);
      const gross = Number(sold?._sum.total ?? 0);
      const returned = returns.filter((row) => row.sale.sellerId === user.id).reduce((sum, row) => sum + Number(row.amount), 0);
      const net = money(gross - returned);
      const percent = Number(user.commissionPercent);
      return { id: user.id, name: user.name, role: user.role, invoices: sold?._count ?? 0, gross: money(gross), returned: money(returned), net, percent, commission: money((net * percent) / 100) };
    })
    .filter((row) => row.invoices > 0 || row.returned > 0 || row.percent > 0)
    .sort((a, b) => b.net - a.net);
  res.json({ rows, totals: { net: money(rows.reduce((sum, row) => sum + row.net, 0)), commission: money(rows.reduce((sum, row) => sum + row.commission, 0)) } });
});
