import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { setSetting } from '../src/lib/settings.js';
import { closeExpiredOrders } from '../src/services/orders.js';

if (!process.env.DATABASE_URL?.includes('_test')) throw new Error('Refusing to run: tests need a *_test database (use npm test)');

let base = '';
let admin = '';
let cashier = '';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function call(token: string | null, path: string, body?: unknown, method?: string, headers: Record<string, string> = {}) {
  const raw = body instanceof Uint8Array || typeof body === 'string';
  const response = await fetch(base + path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') ?? '';
  const data: any = type.includes('json') ? await response.json() : type.includes('sheet') ? Buffer.from(await response.arrayBuffer()) : null;
  return { status: response.status, data };
}

const login = async (email: string) => (await call(null, '/api/auth/login', { email, password: 'correct-horse-battery' })).data.token as string;
const stockOf = async (id: string) => (await prisma.variant.findUniqueOrThrow({ where: { id } })).quantity;

/** A model with one colour and sizes M/L, `quantity` of each. Returns its variants by size. */
async function makeModel(code: string, price: number, quantity: number, cost = price / 2) {
  const created = await call(admin, '/api/products', {
    modelCode: code,
    name: `موديل ${code}`,
    price,
    costPrice: cost,
    cells: ['M', 'L'].map((size) => ({ color: 'أسود', colorHex: '#000000', size, quantity })),
  });
  assert.equal(created.status, 201);
  const product = (await call(admin, `/api/products/${created.data.id}`)).data;
  return { id: product.id as string, M: product.variants.find((v: any) => v.size === 'M'), L: product.variants.find((v: any) => v.size === 'L') };
}

let server: ReturnType<typeof app.listen>;

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

before(async () => {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((table) => `"${table.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  const passwordHash = await bcrypt.hash('correct-horse-battery', 4);
  await prisma.user.createMany({
    data: [
      { name: 'مدير', email: 'admin@test.local', role: 'ADMIN', passwordHash },
      { name: 'كاشير', email: 'cashier@test.local', role: 'CASHIER', passwordHash },
      { name: 'موقوف', email: 'stopped@test.local', role: 'CASHIER', passwordHash },
      { name: 'مشرف', email: 'manager@test.local', role: 'MANAGER', passwordHash },
      { name: 'مخزن', email: 'stock@test.local', role: 'STOCK', passwordHash },
    ],
  });
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = await login('admin@test.local');
  cashier = await login('cashier@test.local');
});

describe('الدخول والصلاحيات', () => {
  it('يرفض كلمة مرور غلط', async () => {
    assert.equal((await call(null, '/api/auth/login', { email: 'admin@test.local', password: 'wrong' })).status, 401);
  });

  it('يرفض أي طلب من غير توكن', async () => {
    assert.equal((await call(null, '/api/products')).status, 401);
  });

  it('الحساب الموقوف بيخرج فورًا حتى لو معاه توكن سليم', async () => {
    const token = await login('stopped@test.local');
    await prisma.user.update({ where: { email: 'stopped@test.local' }, data: { active: false } });
    assert.equal((await call(token, '/api/products')).status, 401);
  });

  it('الكاشير ممنوع من شاشات المدير ومسموح له بالباقي', async () => {
    for (const path of ['/api/suppliers', '/api/reports/stock', '/api/audit', '/api/stocktakes', '/api/export/products.xlsx', '/api/settings/woo']) {
      assert.equal((await call(cashier, path)).status, 403, path);
    }
    for (const path of ['/api/settings/store', '/api/settings/permissions', '/api/carriers', '/api/shipping-rates', '/api/customers']) {
      assert.equal((await call(cashier, path)).status, 200, path);
    }
  });

  it('كل موظف بيغيّر صورته، وصورة غيره محتاجة صاحب المحل', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const me = (await call(cashier, '/api/auth/me')).data.user;
    const mine = await call(cashier, `/api/users/${me.id}/avatar`, png, 'POST', { 'content-type': 'image/png' });
    assert.equal(mine.status, 200);
    assert.match(mine.data.avatarUrl, /\/uploads\/[a-f0-9]{24}\.png$/);
    assert.equal((await call(cashier, '/api/auth/me')).data.user.avatarUrl, mine.data.avatarUrl);

    const adminId = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.local' } })).id;
    assert.equal((await call(cashier, `/api/users/${adminId}/avatar`, png, 'POST', { 'content-type': 'image/png' })).status, 403);
    assert.equal((await call(cashier, `/api/users/${me.id}/avatar`, Buffer.from('not an image at all'), 'POST', { 'content-type': 'image/png' })).status, 400);

    // The owner can remove it, and the file goes with it.
    const removed = await call(admin, `/api/users/${me.id}/avatar`, undefined, 'DELETE');
    assert.equal(removed.status, 200);
    assert.equal(removed.data.avatarUrl, null);
    assert.equal((await fetch(mine.data.avatarUrl)).status, 404);
  });
});

describe('الموديلات والمخزون', () => {
  it('ينشئ موديل بكود واحد وتحته قطع بباركود رقمي', async () => {
    const model = await makeModel('T-100', 400, 5);
    assert.equal(model.M.sku, 'T-100-01-M');
    assert.match(model.M.barcode, /^2\d{7}$/);
    assert.equal(model.M.quantity, 5);
    assert.equal((await call(cashier, '/api/variants/lookup?code=' + model.M.barcode)).data.id, model.M.id);
  });

  it('يرفض كود موديل مكرر، وإنشاء موديل من الكاشير', async () => {
    const body = { modelCode: 'T-100', name: 'مكرر', price: 10, cells: [{ color: 'أحمر', size: 'M', quantity: 1 }] };
    assert.equal((await call(admin, '/api/products', body)).status, 409);
    assert.equal((await call(cashier, '/api/products', { ...body, modelCode: 'T-101' })).status, 403);
  });

  it('الكاشير مبيشوفش التكلفة', async () => {
    const list = (await call(cashier, '/api/products')).data;
    assert.ok(list.every((product: any) => product.costPrice === null));
    assert.ok((await call(admin, '/api/products')).data.some((product: any) => product.costPrice !== null));
  });

  it('الجرد بيسجّل حركة مخزون بالفرق', async () => {
    const model = await makeModel('T-110', 100, 5);
    await call(admin, `/api/products/${model.id}/matrix`, { cells: [{ color: 'أسود', size: 'M', quantity: 2 }] }, 'PUT');
    assert.equal(await stockOf(model.M.id), 2);
    const movements = (await call(admin, `/api/products/${model.id}/movements`)).data;
    assert.deepEqual([movements[0].reason, movements[0].delta, movements[0].balance], ['ADJUSTMENT', -3, 2]);
  });
});

describe('البيع والوردية', () => {
  let model: Awaited<ReturnType<typeof makeModel>>;
  let saleId = '';
  let itemId = '';

  before(async () => {
    model = await makeModel('T-200', 400, 10, 150);
  });

  it('مفيش بيع من غير وردية مفتوحة', async () => {
    const sale = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }], paymentMethod: 'CASH' });
    assert.equal(sale.status, 409);
    assert.equal(await stockOf(model.M.id), 10);
  });

  it('الوردية بتتفتح مرة واحدة، والكاشير مبيشوفش المتوقع في الدرج', async () => {
    const opened = await call(cashier, '/api/shifts/open', { openingCash: 500 });
    assert.equal(opened.status, 201);
    assert.equal(opened.data.expectedCash, null);
    assert.equal((await call(cashier, '/api/shifts/open', { openingCash: 0 })).status, 409);
  });

  it('البيع بيخصم المخزون، وبيع أكتر من المتاح بيترفض من غير ما يغيّر حاجة', async () => {
    const sale = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 2 }], paymentMethod: 'CASH', paid: 1000, customerName: 'ليلى', customerPhone: '+20 100 555 1234' });
    assert.equal(sale.status, 201);
    assert.equal(Number(sale.data.total), 800);
    assert.equal(sale.data.customerPhone, '01005551234');
    assert.equal(Number(sale.data.items[0].unitCost), 150);
    saleId = sale.data.id;
    itemId = sale.data.items[0].id;
    assert.equal(await stockOf(model.M.id), 8);

    const tooMany = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 99 }], paymentMethod: 'CASH' });
    assert.equal(tooMany.status, 409);
    assert.equal(await stockOf(model.M.id), 8);
  });

  it('العميل اتسجّل برقم موبايله', async () => {
    assert.equal((await call(cashier, '/api/customers/lookup?phone=01005551234')).data.name, 'ليلى');
  });

  it('نفس الفاتورة لو اتبعتت مرتين (أوفلاين) بتتسجّل مرة واحدة', async () => {
    const body = { items: [{ variantId: model.L.id, quantity: 1 }], paymentMethod: 'CARD', clientRef: 'offline-ref-0001' };
    const first = await call(cashier, '/api/sales', body);
    const second = await call(cashier, '/api/sales', body);
    assert.equal(first.data.id, second.data.id);
    assert.equal(await stockOf(model.L.id), 9);
  });

  it('حد خصم الكاشير بيشمل خصم القطعة وخصم الفاتورة، والمدير مش عليه حد', async () => {
    const overLine = await call(cashier, '/api/sales', { items: [{ variantId: model.L.id, quantity: 1, unitDiscount: 100 }], paymentMethod: 'CARD' });
    assert.equal(overLine.status, 403);
    const overMixed = await call(cashier, '/api/sales', { items: [{ variantId: model.L.id, quantity: 1, unitDiscount: 30 }], discount: 20, paymentMethod: 'CARD' });
    assert.equal(overMixed.status, 403);
    const allowed = await call(cashier, '/api/sales', { items: [{ variantId: model.L.id, quantity: 1, unitDiscount: 40 }], paymentMethod: 'CARD' });
    assert.equal(allowed.status, 201);
    assert.deepEqual([Number(allowed.data.items[0].unitPrice), Number(allowed.data.items[0].listPrice), Number(allowed.data.total)], [360, 400, 360]);

    await call(admin, '/api/shifts/open', { openingCash: 0 });
    const byAdmin = await call(admin, '/api/sales', { items: [{ variantId: model.L.id, quantity: 1, unitDiscount: 200 }], paymentMethod: 'CARD' });
    assert.equal(byAdmin.status, 201);
  });

  it('الكوبون: حد أدنى، خصم بالنسبة، وعدّاد الاستخدام', async () => {
    await call(admin, '/api/coupons', { code: 'ten', type: 'PERCENT', value: 10, minTotal: 500, maxUses: 1 });
    assert.equal((await call(cashier, '/api/coupons/check', { code: 'TEN', subtotal: 400 })).status, 400);
    const sale = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 2 }], couponCode: 'ten', paymentMethod: 'CARD' });
    assert.deepEqual([Number(sale.data.discount), Number(sale.data.total)], [80, 720]);
    assert.equal((await call(cashier, '/api/coupons/check', { code: 'TEN', subtotal: 800 })).status, 400, 'الكوبون خلص عدد مراته');
  });

  it('ضريبة القيمة المضافة بتتحسب من جوه السعر', async () => {
    await setSetting('store', { name: 'VERO', phone: '', address: '', returnDays: 14, lowStockThreshold: 2, taxNumber: '123-456-789', vatPercent: 14, monthlyTarget: 100000 });
    const sale = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }], paymentMethod: 'CARD' });
    assert.equal(Number(sale.data.total), 400);
    assert.equal(Number(sale.data.vat), 49.12);
    await setSetting('store', { name: 'VERO', phone: '', address: '', returnDays: 14, lowStockThreshold: 2, taxNumber: '', vatPercent: 0, monthlyTarget: 100000 });
  });

  it('الاستبدال: القطعة الراجعة رصيد، والفرق بيتدفع', async () => {
    const pricey = await makeModel('T-210', 650, 3);
    const exchange = await call(cashier, `/api/sales/${saleId}/exchange`, { returns: [{ itemId, quantity: 1 }], items: [{ variantId: pricey.M.id, quantity: 1 }], paymentMethod: 'CASH' });
    assert.equal(exchange.status, 201);
    assert.deepEqual([exchange.data.credit, Number(exchange.data.sale.total), exchange.data.refundDue], [400, 250, 0]);
    assert.equal(await stockOf(pricey.M.id), 2);
  });

  it('المرتجع بيرجّع المخزون، وممنوع أكتر من المباع، وبيتمنع بالصلاحية', async () => {
    const before = await stockOf(model.M.id);
    const tooMany = await call(cashier, `/api/sales/${saleId}/return`, { items: [{ itemId, quantity: 5 }] });
    assert.equal(tooMany.status, 400);
    await call(admin, '/api/settings/permissions', { cashierMaxDiscountPercent: 10, cashierCanRefund: false, cashierCanCancelOrders: false }, 'PUT');
    assert.equal((await call(cashier, `/api/sales/${saleId}/return`, { items: [{ itemId, quantity: 1 }] })).status, 403);
    await call(admin, '/api/settings/permissions', { cashierMaxDiscountPercent: 10, cashierCanRefund: true, cashierCanCancelOrders: false }, 'PUT');
    assert.equal((await call(cashier, `/api/sales/${saleId}/return`, { items: [{ itemId, quantity: 1 }] })).status, 200);
    assert.equal(await stockOf(model.M.id), before + 1);
  });

  it('تقفيل الوردية: المتوقع = الرصيد + الكاش − مرتجع الكاش − المصروف', async () => {
    await call(cashier, '/api/shifts/current/cash', { direction: 'OUT', amount: 50, reason: 'أكياس' });
    // Cash in: 800 sale + 250 exchange difference. Cash out: 400 refund + 50 expense.
    const closed = await call(cashier, '/api/shifts/current/close', { countedCash: 1090 });
    assert.equal(closed.data.expectedCash, 500 + 800 + 250 - 400 - 50);
    assert.equal(closed.data.countedCash, 1090);
    assert.equal((await call(cashier, '/api/shifts/current')).data, null);
  });
});

describe('طلبات الأونلاين', () => {
  let model: Awaited<ReturnType<typeof makeModel>>;
  let carrierId = '';
  const order = (items: unknown[], extra = {}) =>
    call(cashier, '/api/orders', { customerName: 'سارة محمود', phone: '01001112222', address: 'شارع 9', city: 'القاهرة', shippingFee: 60, items, ...extra });

  before(async () => {
    model = await makeModel('T-300', 500, 10);
    carrierId = (await call(admin, '/api/carriers', { name: 'Test Express', code: 'test-express', defaultFee: 70 })).data.id;
    await call(admin, '/api/shipping-rates', { rates: [{ governorate: 'القاهرة', carrierId: null, fee: 60 }, { governorate: 'القاهرة', carrierId, fee: 45 }] }, 'PUT');
  });

  it('الطلب بيخصم من المخزون فورًا، والإلغاء بيرجّعه وبيتمنع عن الكاشير', async () => {
    const created = await order([{ variantId: model.M.id, quantity: 2 }]);
    assert.equal(Number(created.data.total), 1060);
    assert.equal(await stockOf(model.M.id), 8);
    assert.equal((await call(cashier, `/api/orders/${created.data.id}/cancel`, {})).status, 403);
    assert.equal((await call(admin, `/api/orders/${created.data.id}/cancel`, {})).data.status, 'CANCELLED');
    assert.equal(await stockOf(model.M.id), 10);
  });

  it('الدورة كاملة: شحن بسعر المحافظة ← تسليم يبدأ فترة المرتجع ← مرتجع جزئي بفلوسه ← إغلاق تلقائي', async () => {
    const created = await order([{ variantId: model.M.id, quantity: 1 }, { variantId: model.L.id, quantity: 1 }]);
    const id = created.data.id;
    assert.equal((await call(cashier, `/api/orders/${id}/deliver`, {})).status, 409, 'مينفعش يتسلّم قبل الشحن');

    const shipped = await call(cashier, `/api/orders/${id}/ship`, { carrierId, trackingNumber: 'TX1' });
    assert.deepEqual([shipped.data.status, Number(shipped.data.shipment.fee), Number(shipped.data.shipment.codAmount)], ['SHIPPED', 45, 1060]);

    const delivered = await call(cashier, `/api/orders/${id}/deliver`, {});
    const windowDays = (new Date(delivered.data.returnDeadline).getTime() - new Date(delivered.data.deliveredAt).getTime()) / 86_400_000;
    assert.equal(windowDays, 14);
    assert.equal((await call(cashier, '/api/orders/counts')).data.window, 1);

    const returned = await call(cashier, `/api/orders/${id}/return`, { items: [{ itemId: created.data.items[0].id, quantity: 1 }], returnShippingCost: 40 });
    assert.equal(returned.data.status, 'PARTIALLY_RETURNED');
    assert.deepEqual([Number(returned.data.refunds[0].amount), Number(returned.data.refunds[0].shippingCost)], [500, 40]);
    assert.equal(await stockOf(model.M.id), 10);

    await prisma.onlineOrder.update({ where: { id }, data: { returnDeadline: new Date(Date.now() - 1000) } });
    assert.equal(await closeExpiredOrders(), 1);
    assert.equal((await prisma.onlineOrder.findUniqueOrThrow({ where: { id } })).status, 'CLOSED');
  });

  it('طرد اترفض عند الباب بيرجع للمخزون من غير ما يترد فلوس', async () => {
    const created = await order([{ variantId: model.L.id, quantity: 1 }]);
    await call(cashier, `/api/orders/${created.data.id}/ship`, { carrierId });
    const returned = await call(cashier, `/api/orders/${created.data.id}/return`, { items: [{ itemId: created.data.items[0].id, quantity: 1 }] });
    assert.equal(returned.data.status, 'RETURNED');
    assert.equal(returned.data.refunds.length, 0);
  });

  it('استبدال طلب أونلاين: طلب جديد برصيد القطعة الراجعة', async () => {
    const pricey = await makeModel('T-310', 700, 4);
    const created = await order([{ variantId: model.M.id, quantity: 1 }]);
    await call(cashier, `/api/orders/${created.data.id}/ship`, { carrierId });
    await call(cashier, `/api/orders/${created.data.id}/deliver`, {});
    const exchange = await call(cashier, `/api/orders/${created.data.id}/exchange`, { returns: [{ itemId: created.data.items[0].id, quantity: 1 }], items: [{ variantId: pricey.L.id, quantity: 1 }], shippingFee: 60 });
    assert.equal(exchange.status, 201);
    assert.deepEqual([exchange.data.credit, Number(exchange.data.order.total), exchange.data.refundDue], [500, 260, 0]);
    assert.equal(exchange.data.order.exchangeOfId, created.data.id);
    assert.equal(await stockOf(pricey.L.id), 3);
  });

  it('تسوية الشحن بتقفل المحصّل عند الشركة', async () => {
    const due = (await call(admin, '/api/carriers')).data.find((carrier: any) => carrier.id === carrierId).due;
    assert.ok(due.count > 0);
    const unsettled = (await call(admin, `/api/carriers/${carrierId}/unsettled`)).data;
    await call(admin, `/api/carriers/${carrierId}/settle`, { shipmentIds: unsettled.map((shipment: any) => shipment.id), amount: due.collected - due.fees });
    assert.equal((await call(admin, '/api/carriers')).data.find((carrier: any) => carrier.id === carrierId).due.count, 0);
  });
});

describe('المشتريات والجرد و Excel', () => {
  it('فاتورة الشراء بتحسب التكلفة بالمتوسط، ومرتجع المورد بينزّل المديونية والمخزون', async () => {
    const model = await makeModel('T-400', 300, 5, 100); // 10 pieces at cost 100
    const supplier = (await call(admin, '/api/suppliers', { name: 'مصنع' })).data;
    const purchase = await call(admin, '/api/purchases', { supplierId: supplier.id, paid: 500, items: [{ variantId: model.M.id, quantity: 10, unitCost: 160 }] });
    assert.equal(purchase.status, 201);
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: model.id } })).costPrice), 130);
    assert.equal(await stockOf(model.M.id), 15);
    const balance = async () => (await call(admin, '/api/suppliers')).data.find((row: any) => row.id === supplier.id).balance;
    assert.equal(await balance(), 1100);

    const item = (await call(admin, '/api/purchases')).data[0].items[0];
    await call(admin, `/api/purchases/${purchase.data.id}/return`, { items: [{ itemId: item.id, quantity: 2 }] });
    assert.equal(await stockOf(model.M.id), 13);
    assert.equal(await balance(), 780);
    await call(admin, `/api/suppliers/${supplier.id}/payments`, { amount: 780 });
    assert.equal(await balance(), 0);
  });

  it('جرد بالسكانر: المعدود بس هو اللي بيتعدّل، والمخزون مبيتغيرش قبل الاعتماد', async () => {
    const model = await makeModel('T-410', 100, 6);
    const stocktake = (await call(admin, '/api/stocktakes', {})).data;
    assert.equal((await call(admin, '/api/stocktakes', {})).status, 409);
    for (let beep = 0; beep < 4; beep++) await call(admin, `/api/stocktakes/${stocktake.id}/scan`, { code: model.M.barcode });
    assert.equal((await call(admin, `/api/stocktakes/${stocktake.id}/scan`, { code: 'nope' })).status, 404);
    assert.equal(await stockOf(model.M.id), 6);

    const applied = await call(admin, `/api/stocktakes/${stocktake.id}/apply`, { zeroUncounted: false });
    assert.deepEqual(applied.data, { changed: 1, shortage: 2, surplus: 0 });
    assert.equal(await stockOf(model.M.id), 4);
    assert.equal(await stockOf(model.L.id), 6);
    assert.equal((await call(admin, `/api/stocktakes/${stocktake.id}/scan`, { code: model.M.barcode })).status, 409);
  });

  it('Excel: التصدير بيتقري، والاستيراد بيضيف ويعدّل، والملف الغلط مبيحفظش حاجة', async () => {
    const model = await makeModel('T-420', 200, 3);
    const exported = await call(admin, '/api/export/products.xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exported.data);
    const codes = workbook.worksheets[0].getColumn(1).values as unknown[];
    assert.ok(codes.includes('T-420'));

    const build = async (rows: unknown[][]) => {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet('x');
      sheet.addRow(['كود الموديل', 'اسم الموديل', 'القسم', 'سعر البيع', 'التكلفة', 'اللون', 'المقاس', 'الكمية']);
      rows.forEach((row) => sheet.addRow(row));
      return new Uint8Array(await book.xlsx.writeBuffer());
    };
    const upload = (file: Uint8Array) => call(admin, '/api/import/products', file, 'POST', { 'content-type': XLSX });

    const bad = await upload(await build([['T-420', '', '', '', '', 'أسود', 'M', 9], ['NEW-1', '', '', '', '', 'أحمر', 'S', 1]]));
    assert.equal(bad.status, 400);
    assert.equal(await stockOf(model.M.id), 3, 'ملف فيه خطأ: مفيش صف اتحفظ');

    const good = await upload(await build([['T-420', '', '', '', '', 'أسود', 'M', 9], ['T-420', '', '', '', '', 'أحمر', 'M', 2], ['NEW-1', 'جديد', 'قمصان', 250, 100, 'أبيض', 'S', 4]]));
    assert.deepEqual(good.data, { models: 1, variants: 2, adjusted: 1 });
    assert.equal(await stockOf(model.M.id), 9);
    assert.equal((await prisma.variant.findUniqueOrThrow({ where: { sku: 'T-420-02-M' } })).quantity, 2);
  });

  it('تقرير الفترة بيطلع أرقام متسقة', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    await call(admin, '/api/expenses', { category: 'إيجار', amount: 1000 });
    const report = (await call(admin, `/api/reports/period?from=${today}&to=${today}`)).data;
    assert.equal(report.expenses.total, 1000);
    assert.equal(report.grossProfit, Math.round((report.store.revenue - report.store.cost + report.online.revenue - report.online.cost) * 100) / 100);
    assert.equal(report.netProfit, Math.round((report.grossProfit + report.shipping.income - report.shipping.cost - 1000) * 100) / 100);
    assert.ok(report.vat > 0);
  });
});

describe('الـ API العام والـ webhooks', () => {
  it('لازم مفتاح، والطلب بنفس المرجع بيتسجّل مرة واحدة', async () => {
    const model = await makeModel('T-500', 300, 5);
    assert.equal((await call(null, '/api/public/v1/products')).status, 401);
    const key = (await call(admin, '/api/api-keys', { name: 'site' })).data.key;
    const headers = { 'x-api-key': key };
    const stock = await call(null, `/api/public/v1/stock?sku=${model.M.sku}`, undefined, 'GET', headers);
    assert.deepEqual(stock.data, [{ sku: model.M.sku, inStock: 5 }]);
    const body = { reference: 'WEB-1', customerName: 'عميل', phone: '01009998888', address: 'عنوان', items: [{ sku: model.M.sku, quantity: 1 }] };
    const first = await call(null, '/api/public/v1/orders', body, 'POST', headers);
    const second = await call(null, '/api/public/v1/orders', body, 'POST', headers);
    assert.equal(first.status, 201);
    assert.equal(first.data.id, second.data.id);
    assert.equal(await stockOf(model.M.id), 4);
  });

  it('webhook ووكومرس: التوقيع الغلط بيترفض، والصح بيسجّل الطلب ويخصم المخزون', async () => {
    const model = await makeModel('T-510', 300, 5);
    await setSetting('woo', { enabled: false, url: '', consumerKey: '', consumerSecret: '', webhookSecret: 'hook-secret' });
    const payload = JSON.stringify({ id: 9001, number: '9001', status: 'processing', payment_method: 'cod', shipping_total: '50', billing: { first_name: 'منى', last_name: 'علي', phone: '01007776666', address_1: 'شارع', city: 'الجيزة' }, line_items: [{ sku: model.L.sku, name: 'x', quantity: 2, price: 300 }] });
    const headers = { 'content-type': 'application/json', 'x-wc-webhook-topic': 'order.created' };
    const forged = await call(null, '/api/public/webhooks/woocommerce', payload, 'POST', { ...headers, 'x-wc-webhook-signature': 'AAAA' });
    assert.equal(forged.status, 401);
    assert.equal(await stockOf(model.L.id), 5);

    const signature = crypto.createHmac('sha256', 'hook-secret').update(payload).digest('base64');
    const genuine = await call(null, '/api/public/webhooks/woocommerce', payload, 'POST', { ...headers, 'x-wc-webhook-signature': signature });
    assert.equal(genuine.status, 200);
    assert.equal(await stockOf(model.L.id), 3);
    const saved = await prisma.onlineOrder.findUniqueOrThrow({ where: { externalId: 'woo:9001' } });
    assert.deepEqual([saved.customerName, Number(saved.total)], ['منى علي', 650]);
    // The same webhook delivered again must not create or deduct twice.
    await call(null, '/api/public/webhooks/woocommerce', payload, 'POST', { ...headers, 'x-wc-webhook-signature': signature });
    assert.equal(await stockOf(model.L.id), 3);
  });
});

describe('الأدوار', () => {
  const cell = [{ color: 'أسود', size: 'M', quantity: 1 }];

  it('أمين المخزن: يضيف ويجرد ويشتري ويشوف التكلفة، لكن ميبيعش ولا يشوف تقارير', async () => {
    const stock = await login('stock@test.local');
    assert.equal((await call(stock, '/api/products', { modelCode: 'R-1', name: 'من المخزن', price: 100, costPrice: 40, cells: cell })).status, 201);
    assert.ok((await call(stock, '/api/products?q=R-1')).data[0].costPrice !== null);
    assert.equal((await call(stock, '/api/suppliers')).status, 200);
    assert.equal((await call(stock, '/api/stocktakes')).status, 200);
    assert.equal((await call(stock, '/api/export/products.xlsx')).status, 200);
    for (const path of ['/api/sales', '/api/shifts/current', '/api/orders/counts', '/api/customers', '/api/reports/stock', '/api/export/sales.xlsx?from=2026-01-01&to=2026-01-02', '/api/users']) {
      assert.equal((await call(stock, path)).status, 403, path);
    }
    assert.equal((await call(stock, '/api/shifts/open', { openingCash: 0 })).status, 403);
  });

  it('المدير: يبيع من غير حد خصم ويشوف التقارير، لكن ملوش في الإعدادات والحسابات', async () => {
    const manager = await login('manager@test.local');
    const model = await makeModel('R-2', 200, 3);
    await call(manager, '/api/shifts/open', { openingCash: 0 });
    const sale = await call(manager, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }], discount: 150, paymentMethod: 'CARD' });
    assert.equal(sale.status, 201);
    assert.equal((await call(manager, '/api/shifts/current')).data.expectedCash, 0, 'المدير بيشوف المتوقع في الدرج');
    for (const path of ['/api/reports/stock', '/api/audit', '/api/suppliers', '/api/shifts']) assert.equal((await call(manager, path)).status, 200, path);
    for (const path of ['/api/users', '/api/settings/woo', '/api/api-keys', '/api/backups', '/api/coupons']) assert.equal((await call(manager, path)).status, 403, path);
    assert.equal((await call(manager, '/api/settings/permissions', { cashierMaxDiscountPercent: 99, cashierCanRefund: true, cashierCanCancelOrders: true }, 'PUT')).status, 403);
  });

  it('الدخول بيرجّع صلاحيات الحساب', async () => {
    const response = await call(null, '/api/auth/login', { email: 'cashier@test.local', password: 'correct-horse-battery' });
    assert.deepEqual(response.data.user.capabilities, ['sell']);
  });
});
