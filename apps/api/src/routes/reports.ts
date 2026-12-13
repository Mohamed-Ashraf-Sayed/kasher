import { Router } from 'express';
import { categoryLabel } from '../lib/categories.js';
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
      items: { include: { variant: { select: { product: { select: { id: true, modelCode: true, brand: true, category: { select: { name: true, path: true } } } } } } } },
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
      add(categories, categoryLabel(product.category) ?? '', categoryLabel(product.category) ?? 'بدون قسم', kept, revenue, cost);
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
    select: { id: true, name: true, modelCode: true, brand: true, season: true, price: true, salePrice: true, costPrice: true, category: { select: { name: true, path: true } }, variants: { select: { quantity: true } } },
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
        category: categoryLabel(product.category),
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

/**
 * What needs a look right now: models in demand, models running out, stock that is not moving,
 * and who came in today. Each account gets the parts that match its work.
 */
reportsRouter.get('/alerts', async (req, res) => {
  const store = await getSetting('store');
  const fastSellPieces = store.fastSellPieces ?? 5;
  const lowModelPieces = store.lowModelPieces ?? 5;
  const staleDays = store.staleDays ?? 15;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const staleFrom = new Date(today.getTime() - staleDays * 86_400_000);
  const stock = can(req.user, 'catalog') || can(req.user, 'reports');
  const people = can(req.user, 'sell');

  type Model = { id: string; name: string; modelCode: string; pieces: number };
  let fast: (Model & { sold: number })[] = [];
  let low: Model[] = [];
  let stale: (Model & { lastSoldAt: Date | null })[] = [];
  /** Models that will run out within a week at the pace of the last two weeks: time to order again. */
  let reorder: (Model & { sold: number; daysLeft: number })[] = [];

  if (stock) {
    const [products, soldToday, orderedToday, shopMoves, onlineMoves] = await Promise.all([
      prisma.product.findMany({ where: { active: true }, select: { id: true, name: true, modelCode: true, createdAt: true, variants: { select: { id: true, quantity: true } } } }),
      prisma.saleItem.findMany({ where: { sale: { createdAt: { gte: today } } }, select: { variantId: true, quantity: true, returnedQty: true } }),
      prisma.onlineOrderItem.findMany({ where: { order: { createdAt: { gte: today }, status: { not: 'CANCELLED' } }, variantId: { not: null } }, select: { variantId: true, quantity: true } }),
      prisma.stockMovement.groupBy({ by: ['variantId'], where: { reason: 'SALE' }, _max: { createdAt: true } }),
      prisma.stockMovement.groupBy({ by: ['variantId'], where: { reason: 'ONLINE_ORDER' }, _max: { createdAt: true } }),
    ]);
    const modelOf = new Map(products.flatMap((product) => product.variants.map((variant) => [variant.id, product.id] as const)));
    const sold = new Map<string, number>();
    for (const item of soldToday) {
      const id = modelOf.get(item.variantId);
      if (id) sold.set(id, (sold.get(id) ?? 0) + item.quantity - item.returnedQty);
    }
    for (const item of orderedToday) {
      const id = item.variantId && modelOf.get(item.variantId);
      if (id) sold.set(id, (sold.get(id) ?? 0) + item.quantity);
    }
    const lastSold = new Map<string, Date>();
    for (const row of [...shopMoves, ...onlineMoves]) {
      const id = modelOf.get(row.variantId);
      const at = row._max.createdAt;
      if (id && at && (lastSold.get(id)?.getTime() ?? 0) < at.getTime()) lastSold.set(id, at);
    }
    const models = products.map((product) => ({
      id: product.id,
      name: product.name,
      modelCode: product.modelCode,
      pieces: product.variants.reduce((sum, variant) => sum + Math.max(0, variant.quantity), 0),
      createdAt: product.createdAt,
    }));
    fast = models
      .filter((model) => (sold.get(model.id) ?? 0) >= fastSellPieces)
      .map(({ createdAt: _createdAt, ...model }) => ({ ...model, sold: sold.get(model.id)! }))
      .sort((a, b) => b.sold - a.sold);
    low = models
      .filter((model) => model.pieces > 0 && model.pieces <= lowModelPieces)
      .map(({ createdAt: _createdAt, ...model }) => model)
      .sort((a, b) => a.pieces - b.pieces);
    const since = new Date(today.getTime() - 14 * 86_400_000);
    const [recentShop, recentOnline] = await Promise.all([
      prisma.saleItem.findMany({ where: { sale: { createdAt: { gte: since } } }, select: { variantId: true, quantity: true, returnedQty: true } }),
      prisma.onlineOrderItem.findMany({ where: { order: { createdAt: { gte: since }, status: { not: 'CANCELLED' } }, variantId: { not: null } }, select: { variantId: true, quantity: true, returnedQty: true } }),
    ]);
    const pace = new Map<string, number>();
    for (const item of [...recentShop, ...recentOnline]) {
      const id = item.variantId && modelOf.get(item.variantId);
      if (id) pace.set(id, (pace.get(id) ?? 0) + item.quantity - item.returnedQty);
    }
    reorder = models
      .map(({ createdAt: _createdAt, ...model }) => ({ ...model, sold: pace.get(model.id) ?? 0 }))
      .filter((model) => model.sold >= 3 && model.pieces > 0)
      .map((model) => ({ ...model, daysLeft: Math.floor(model.pieces / (model.sold / 14)) }))
      .filter((model) => model.daysLeft <= 7)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    stale = models
      .filter((model) => model.pieces > 0 && model.createdAt < staleFrom && (lastSold.get(model.id) ?? model.createdAt) < staleFrom)
      .map(({ createdAt: _createdAt, ...model }) => ({ ...model, lastSoldAt: lastSold.get(model.id) ?? null }))
      .sort((a, b) => b.pieces - a.pieces);
  }

  let customers = null;
  if (people) {
    const [newToday, newThisMonth, newLastMonth, todaySales] = await Promise.all([
      prisma.customer.findMany({ where: { createdAt: { gte: today } }, select: { id: true, name: true, phone: true }, orderBy: { createdAt: 'desc' } }),
      prisma.customer.count({ where: { createdAt: { gte: monthStart } } }),
      prisma.customer.count({ where: { createdAt: { gte: lastMonthStart, lt: monthStart } } }),
      prisma.sale.findMany({
        where: { createdAt: { gte: today }, customer: { createdAt: { lt: today } } },
        select: { total: true, customer: { select: { id: true, name: true, phone: true, _count: { select: { sales: true } } } } },
      }),
    ]);
    const back = new Map<string, { id: string; name: string; phone: string; invoices: number; today: number }>();
    for (const sale of todaySales) {
      if (!sale.customer) continue;
      const entry = back.get(sale.customer.id) ?? { id: sale.customer.id, name: sale.customer.name, phone: sale.customer.phone, invoices: sale.customer._count.sales, today: 0 };
      entry.today = money(entry.today + Number(sale.total));
      back.set(sale.customer.id, entry);
    }
    customers = { newToday, newThisMonth, newLastMonth, returningToday: [...back.values()] };
  }

  res.json({
    thresholds: { fastSellPieces, lowModelPieces, staleDays },
    fast: fast.slice(0, 30),
    low: low.slice(0, 30),
    lowCount: low.length,
    stale: stale.slice(0, 30),
    staleCount: stale.length,
    reorder: reorder.slice(0, 30),
    webReturns: can(req.user, 'sell')
      ? (
          await prisma.onlineReturn.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 20, include: { order: { select: { seq: true, customerName: true } } } })
        ).map((entry) => ({ id: entry.id, seq: entry.seq, order: entry.order.seq, customer: entry.order.customerName, pieces: entry.pieces, reason: entry.reason, createdAt: entry.createdAt }))
      : [],
    customers,
  });
});

/** New customers month by month, and who they were in the chosen month. */
reportsRouter.get('/reports/customers', requireCan('reports'), async (req, res) => {
  const { month } = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query);
  const [year, index] = month.split('-').map(Number);
  const start = new Date(year, index - 1, 1);
  const end = new Date(year, index, 1);
  const yearFrom = new Date(year, index - 12, 1);

  const [joined, added, buyers] = await Promise.all([
    prisma.customer.findMany({ where: { createdAt: { gte: yearFrom, lt: end } }, select: { createdAt: true } }),
    prisma.customer.findMany({
      where: { createdAt: { gte: start, lt: end } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, phone: true, createdAt: true,
        sales: { select: { total: true } },
        orders: { where: { status: { not: 'CANCELLED' } }, select: { total: true } },
      },
    }),
    // Customers from before this month who bought again during it.
    prisma.customer.findMany({
      where: { createdAt: { lt: start }, OR: [{ sales: { some: { createdAt: { gte: start, lt: end } } } }, { orders: { some: { createdAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } } } }] },
      orderBy: { name: 'asc' },
      select: {
        id: true, name: true, phone: true, createdAt: true,
        sales: { where: { createdAt: { gte: start, lt: end } }, select: { total: true } },
        orders: { where: { createdAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } }, select: { total: true } },
      },
    }),
  ]);

  const row = (customer: (typeof added)[number]) => ({
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    createdAt: customer.createdAt,
    invoices: customer.sales.length + customer.orders.length,
    spent: money([...customer.sales, ...customer.orders].reduce((sum, entry) => sum + Number(entry.total), 0)),
  });
  const months = Array.from({ length: 12 }, (_, offset) => {
    const from = new Date(year, index - 12 + offset, 1);
    const to = new Date(year, index - 11 + offset, 1);
    return { month: from.toISOString(), count: joined.filter((customer) => customer.createdAt >= from && customer.createdAt < to).length };
  });

  res.json({ month, months, added: added.map(row), returning: buyers.map(row) });
});
