import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { categoryAt } from '../src/lib/categories.js';
import { UPLOADS_DIR } from '../src/routes/products.js';
import { setSetting } from '../src/lib/settings.js';
import { closeExpiredOrders } from '../src/services/orders.js';
import { summarizeShift } from '../src/services/shifts.js';

if (!process.env.DATABASE_URL?.includes('_test')) throw new Error('Refusing to run: tests need a *_test database (use npm test)');

let base = '';
let admin = '';
let cashier = '';
let onlineSafe = '';
const paymentFor = (source = onlineSafe, reference?: string) => ({ source, operationId: crypto.randomUUID(), reference });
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
  onlineSafe = (await prisma.account.create({ data: { name: 'خزنة الأونلاين', type: 'SAFE', openingBalance: 5000 } })).id;
  await setSetting('accounts', {safe:onlineSafe, CARD:null, INSTAPAY:null, WALLET:null});
});

describe('الدخول والصلاحيات', () => {
  it('يرفض كلمة مرور غلط', async () => {
    assert.equal((await call(null, '/api/auth/login', { email: 'admin@test.local', password: 'wrong' })).status, 401);
  });

  it('الدخول السريع مقفول إلا لو السيرفر شغال بـ QUICK_LOGIN=1', async () => {
    const someone = await prisma.user.findFirstOrThrow({ where: { email: 'admin@test.local' } });
    delete process.env.QUICK_LOGIN;
    assert.equal((await call(null, '/api/auth/quick', { userId: someone.id })).status, 404);
    process.env.QUICK_LOGIN = '1';
    const opened = await call(null, '/api/auth/quick', { userId: someone.id });
    delete process.env.QUICK_LOGIN;
    assert.equal(opened.status, 200);
    assert.ok(opened.data.token);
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
    assert.equal(Number((await prisma.saleItem.findUniqueOrThrow({ where: { id: sale.data.items[0].id } })).unitCost), 150);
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

  it('تحديث تليفون وسياسة الإيصال القديم مع الاحتفاظ بباقي الإعدادات', async () => {
    await setSetting('store', { name: 'FERO STORE | فيرو ستور', receiptTitle: 'FERO STORE', phone: 'old', receiptNote: 'سياسة قديمة', address: 'عنوان المحل', returnDays: 14, lowStockThreshold: 2, taxNumber: '', vatPercent: 0, monthlyTarget: 100000 });
    const store = (await call(admin, '/api/settings/store')).data;
    assert.equal(store.name, 'VERO');
    assert.equal(store.receiptTitle, 'VERO');
    assert.equal(store.phone, '01006000675');
    assert.equal(store.receiptNote, 'الاستبدال والاسترجاع خلال 14 يومًا');
    assert.equal(store.address, 'عنوان المحل');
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

    const returned = await call(cashier, `/api/orders/${id}/return`, { items: [{ itemId: created.data.items[0].id, quantity: 1 }], returnShippingCost: 40, payment: paymentFor() });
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
    await call(admin, `/api/carriers/${carrierId}/settle`, { shipmentIds: unsettled.map((shipment: any) => shipment.id), amount: due.collected - due.fees, payment: paymentFor() });
    assert.equal((await call(admin, '/api/carriers')).data.find((carrier: any) => carrier.id === carrierId).due.count, 0);
  });

  it('خصم مرتجع من الشركة وتوريد جزئي ثم كامل بدون تكرار أو قيد معلق', async () => {
    const { buildJournal } = await import('../src/services/accounting.js');
    const { accountBalance } = await import('../src/lib/accounts.js');
    const bank = await prisma.account.create({ data: { name: 'تحصيل إنستاباي', type: 'BANK' } });
    const wallet = await prisma.account.create({ data: { name: 'محفظة الرد', type: 'WALLET', openingBalance: 800 } });
    await setSetting('accounts', { safe: onlineSafe, INSTAPAY: bank.id, CARD: bank.id, WALLET: wallet.id });
    const made = (await order([{ variantId: model.M.id, quantity: 2 }])).data;
    const path = '/api/orders/' + made.id;
    const shipment = (await call(admin, path + '/ship', { carrierId })).data.shipment;
    assert.equal((await call(admin, path + '/deliver', {})).status, 200);
    const items = [{ itemId: made.items[0].id, quantity: 1 }];
    const back = (payment?: ReturnType<typeof paymentFor>) => call(admin, path + '/return', { items, payment });
    const first = paymentFor('CARRIER');
    const initial = await stockOf(model.M.id);
    assert.equal((await back()).status, 400);
    assert.deepEqual((await Promise.all([back(first), back(first)])).map(r => r.status).sort(), [200,409]);
    assert.equal(await stockOf(model.M.id), initial + 1);
    const receipt = await prisma.onlinePosting.findUniqueOrThrow({ where: { operationId: first.operationId } });
    assert.equal(await prisma.accountEntry.count({ where: { refId: receipt.refId } }), 0);
    const base = '/api/carriers/' + carrierId;
    const due = async () => (await call(admin, base + '/unsettled')).data.find((s: any) => s.id === shipment.id)?.remaining;
    assert.equal(await due(), 515);
    const collect = (amount: number, payment: ReturnType<typeof paymentFor>) =>
      call(admin, base + '/settle', { amount, payment, shipmentIds: [shipment.id] });
    const part = paymentFor('INSTAPAY', 'TX-567');
    assert.deepEqual((await Promise.all([collect(200, part), collect(200, part)])).map(r => r.status).sort(), [201,409]);
    assert.equal(await due(), 315);
    assert.equal((await call(admin, base + '/settle', {
      amount: 200, payment: paymentFor(bank.id), shipmentIds: [shipment.id], expected: 515,
    })).status, 409);
    assert.equal((await collect(200, paymentFor('INSTAPAY', 'tx-567'))).status, 409);
    assert.equal((await collect(316, paymentFor(bank.id))).status, 409);
    assert.equal((await back(paymentFor('CARRIER'))).status, 409);
    assert.equal((await back(paymentFor(wallet.id))).status, 200);
    assert.equal(await stockOf(model.M.id), initial + 2);
    assert.equal(await accountBalance(prisma, wallet.id), 300);
    assert.equal(await due(), 315, 'الطلب اتسلّم قبل ما يرجع، فالشركة لسه عليها الباقي');
    assert.equal((await collect(315, paymentFor(bank.id))).status, 201);
    assert.equal((await collect(315, paymentFor(bank.id))).status, 409);
    assert.equal(await due(), undefined);
    assert.equal(await accountBalance(prisma, bank.id), 515);
    const journal = await buildJournal();
    const docs = await prisma.onlinePosting.findMany({ where: { OR: [{ refId: receipt.refId }, { accountId: { in: [wallet.id,bank.id] } }] } });
    assert.equal(docs.length, 4);
    for (const doc of docs) {
      const prefix = doc.kind === 'ORDER_REFUND' ? 'order-refund-' : 'settlement-';
      const posted = journal.filter(e => e.id === prefix + doc.refId);
      assert.equal(posted.length, 1);
      assert.equal(posted[0].lines.some(l => l.key === 'SUSPENSE'), false);
      assert.equal(posted[0].lines.reduce((n,l) => n+l.debit-l.credit,0), 0);
      const key = doc.accountId ? 'TREASURY:' + doc.accountId : 'CARRIERS';
      assert.ok(posted[0].lines.some(l => l.key === key && l.debit-l.credit === Number(doc.amount)));
      const entries = await prisma.accountEntry.findMany({where:{refId:doc.refId}});
      for (const entry of entries) assert.ok(!journal.some(e => e.id === 'treasury-' + entry.id));
    }
    assert.equal((await call(cashier,'/api/online-postings')).status,403);
    assert.ok((await call(admin,'/api/online-postings')).data.some((row: any) => row.reference==='TX-567' && row.userName==='مدير'));
  });

  it('فرق الاستبدال وشحن المرتجع يخرجوا مرة واحدة من نفس الحساب', async () => {
    const cheap = await makeModel('T-REF-EX', 325, 3);
    const made = (await order([{ variantId: model.L.id, quantity: 2 }])).data;
    const path = '/api/orders/' + made.id;
    await call(admin, path + '/ship', { carrierId });
    await call(admin, path + '/deliver', {});
    const payment = paymentFor();
    const exchange = () => call(admin, path + '/exchange', {
      returns: [{ itemId: made.items[0].id, quantity: 1 }], items: [{ variantId: cheap.M.id, quantity: 1 }],
      payment, returnShippingCost: 20, shippingFee: 35,
    });
    assert.equal((await exchange()).status,201);
    assert.equal((await exchange()).status,409);
    const doc = await prisma.onlinePosting.findUniqueOrThrow({ where: { operationId: payment.operationId } });
    assert.equal(Number(doc.amount),-195);
    assert.equal(await prisma.accountEntry.count({where:{refId:doc.refId,amount:-195}}),1);
    assert.equal(await prisma.onlineOrder.count({where:{exchangeOfId:made.id}}),1);
    assert.equal(await stockOf(cheap.M.id),2);
  });

  it('ردان متزامنان من محفظة رصيدها يكفي عملية واحدة فقط', async () => {
    const wallet = await prisma.account.create({ data: { name: 'محفظة', type: 'WALLET', openingBalance: 500 } });
    const refund = async () => {
      const made = (await order([{ variantId: model.M.id, quantity: 1 }])).data;
      const path = '/api/orders/' + made.id;
      await call(admin, path + '/ship', { carrierId });
      await call(admin, path + '/deliver', {});
      const body = { items: [{ itemId: made.items[0].id, quantity: 1 }], payment: paymentFor(wallet.id) };
      assert.equal((await call(cashier, path + '/return', body)).status, 403);
      return () => call(admin, path + '/return', body);
    };
    const a = await refund(), b = await refund();
    assert.deepEqual((await Promise.all([a(),b()])).map(r=>r.status).sort(), [200,409]);
    assert.equal(await prisma.accountEntry.count({where:{accountId:wallet.id}}),1);
    assert.equal(await prisma.onlinePosting.count({where:{accountId:wallet.id}}),1);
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

  it('المتجر يراجع السعر والشحن، يمنع البيع فوق المخزون ويقبل إعادة الإرسال مرة واحدة', async () => {
    const model = await makeModel('STORE-1', 220, 1);
    await prisma.product.update({ where: { id: model.id }, data: { webPrice: 200 } });
    const rate = await prisma.shippingRate.create({ data: { governorate: 'دمياط', fee: 60 } });
    const key = (await call(admin, '/api/api-keys', { name: 'store' })).data.key;
    const body = { reference: crypto.randomUUID(), customerName: 'عميل', phone: '01009998877', address: 'عنوان تجريبي', city: 'دمياط', shippingFee: 60, items: [{ sku: model.M.sku, quantity: 1, price: 200 }] };
    const submit = (data: unknown) => call(null, '/api/public/v1/checkout', data, 'POST', { 'x-api-key': key });
    assert.equal((await submit({ ...body, shippingFee: 0 })).status, 409);
    assert.equal((await submit({ ...body, items: [{ ...body.items[0], price: 1 }] })).status, 409);
    assert.equal((await submit({ ...body, items: [{ ...body.items[0], quantity: 2 }] })).status, 409);
    assert.equal(await stockOf(model.M.id), 1);
    const copies = await Promise.all([submit(body), submit(body)]);
    assert.deepEqual(copies.map(x => x.status).sort(), [200, 201]);
    assert.equal(copies[0].data.total, 260);
    assert.equal(copies[0].data.number, copies[1].data.number);
    assert.equal((await submit({ ...body, reference: crypto.randomUUID() })).status, 409);
    assert.equal(await stockOf(model.M.id), 0);
    await prisma.shippingRate.delete({ where: { id: rate.id } });
  });

  it('متابعة طلب المتجر برمز خاص ومرتجع لا يكرر حجز الكمية', async () => {
    const model = await makeModel('STORE-TRACK', 370, 3);
    const rate = await prisma.shippingRate.create({ data: { governorate:'أسوان',fee:90 } });
    const headers = { 'x-api-key':(await call(admin,'/api/api-keys',{name:'track'})).data.key };
    const reference = crypto.randomUUID();
    const sku = model.M.sku;
    const order = await call(null,'/api/public/v1/checkout',{reference,customerName:'اختبار',phone:'01000000000',address:'عنوان تجريبي',city:'أسوان',shippingFee:90,items:[{sku,quantity:2,price:370}]},'POST',headers);
    assert.equal(order.status,201);
    const track = (data:unknown)=>call(null,'/api/public/v1/store/order',data,'POST',headers);
    assert.equal((await track({reference:crypto.randomUUID()})).status,404);
    assert.equal((await track({reference:String(order.data.number)})).status,400);
    const receipt=(await track({reference})).data;
    assert.equal(receipt.status,'NEW');
    assert.equal(receipt.phone,undefined);
    assert.equal(receipt.address,undefined);
    assert.equal(receipt.total,830);
    const request={id:crypto.randomUUID(),reason:'مقاس',items:[{sku,quantity:1}]};
    assert.equal((await track({reference,request})).status,409);
    const where={externalId:'api:WEB-'+reference};
    await prisma.onlineOrder.update({where,data:{status:'DELIVERED',returnDeadline:new Date(Date.now()+86400000)}});
    assert.equal((await track({reference,request:{...request,items:[...request.items,...request.items]}})).status,400);
    const [one,two]=await Promise.all([track({reference,request}),track({reference,request})]);
    assert.equal(one.data.returns.length,1);
    assert.equal(one.data.items[0].returnable,1);
    assert.equal(one.data.returns[0].number,two.data.returns[0].number);
    assert.equal((await track({reference,request:{...request,id:crypto.randomUUID(),items:[{sku,quantity:2}]}})).status,409);
    await prisma.onlineOrder.update({where,data:{returnDeadline:new Date(0)}});
    assert.equal((await track({reference,request:{...request,id:crypto.randomUUID()}})).status,409);
    assert.equal(await stockOf(model.M.id),1);
    await prisma.onlineOrder.delete({where});
    await prisma.shippingRate.delete({where:{id:rate.id}});
  });

  it('محاكاة الشحن محلية فقط ورقم البوليصة التجريبي ما بيتبعتش لشركة الشحن', async () => {
    const { createShipment, trackingLink, demoShipping } = await import('../src/services/carriers.js');
    const demo = process.env.VERO_DEMO_SHIPPING;
    const mode = process.env.NODE_ENV;
    const order = await prisma.onlineOrder.findFirstOrThrow();
    const carrier = await prisma.carrier.create({ data: { name: 'Demo', code: 'wb-demo', adapter: 'JNT' } });
    try {
      process.env.VERO_DEMO_SHIPPING = '1';
      process.env.NODE_ENV = 'test';
      const waybill = await createShipment({ order, carrier });
      assert.match(waybill.trackingNumber!, /^DEMO-JNT-/);
      assert.equal((await createShipment({ order, carrier })).trackingNumber, waybill.trackingNumber);
      const urgent = await createShipment({ order, carrier: { ...carrier, adapter: 'URGENT' } });
      assert.match(urgent.trackingNumber!, /^DEMO-URG-/);
      assert.equal((await createShipment({ order, carrier, trackingNumber: 'custom' })).trackingNumber, 'custom');
      assert.equal(trackingLink('https://example.test/{tracking}', waybill.trackingNumber), null);
      assert.equal(trackingLink('https://example.test/{tracking}', 'A/B'), 'https://example.test/A%2FB');
      assert.equal(trackingLink('http://example.test/{tracking}', 'A'), null);
      assert.equal(demoShipping('MANUAL'), false);
      process.env.NODE_ENV = 'production';
      assert.equal(demoShipping('JNT'), false);
      assert.equal((await createShipment({ order, carrier })).trackingNumber, null);
    } finally {
      if (demo === undefined) delete process.env.VERO_DEMO_SHIPPING; else process.env.VERO_DEMO_SHIPPING = demo;
      if (mode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = mode;
    }
  });

  it('كل مرحلة لها حالة مستقلة في ووكومرس والتجهيز والإقفال بيتزامنوا تلقائيًا', async () => {
    const { handleOrderWebhook, wooStatus } = await import('../src/services/woo.js');
    assert.deepEqual(wooStatus, {
      NEW: 'processing', PREPARING: 'vero-preparing', SHIPPED: 'vero-shipped',
      DELIVERED: 'vero-delivered', PARTIALLY_RETURNED: 'vero-partial',
      CLOSED: 'completed', RETURNED: 'vero-returned', CANCELLED: 'cancelled',
    });
    const model = await makeModel('T-STAGES', 200, 5);
    const carrier = await prisma.carrier.create({ data: { name: 'Local test', code: 'stages-test' } });
    for (const remoteId of [77801, 77802]) {
      await handleOrderWebhook({
        id: remoteId, status: 'processing', billing: { phone: '01002200221' },
        line_items: [{ sku: model.M.sku, price: 200, quantity: 1 }],
      });
      const where = { externalId: 'woo:' + remoteId };
      const { id } = await prisma.onlineOrder.findUniqueOrThrow({ where });
      const stage = async (action: string, status: string, body = {}) => {
        const jobs = { type: 'PUSH_ORDER' as const, targetId: id, status: 'PENDING' as const };
        assert.equal(await prisma.syncJob.count({ where: jobs }), 0);
        if (action === 'expire') {
          await prisma.onlineOrder.update({ where, data: { returnDeadline: new Date(0) } });
          await closeExpiredOrders();
        } else {
          const response = await call(admin, '/api/orders/' + id + '/' + action, body);
          assert.equal(response.status, 200, action);
        }
        assert.equal((await prisma.onlineOrder.findUniqueOrThrow({ where })).status, status);
        const queued = await prisma.syncJob.updateMany({ where: jobs, data: { status: 'DONE' } });
        assert.equal(queued.count, 1, action);
      };
      await stage('prepare', 'PREPARING');
      await stage('ship', 'SHIPPED', { carrierId: carrier.id });
      await stage('deliver', 'DELIVERED');
      await stage(remoteId === 77801 ? 'close' : 'expire', 'CLOSED');
    }
  });

  it('استرداد ووكومرس يتزامن مرة لكل مرتجع وقت الاستلام أو بعده بنفس المرجع عند إعادة المحاولة', async () => {
    const { handleOrderWebhook, pushRefund } = await import('../src/services/woo.js');
    const model = await makeModel('T-REFUND', 250, 6);
    await handleOrderWebhook({ id: 77804, status: 'processing', billing: { phone: '01002200222' },
      line_items: [{ sku: model.M.sku, price: 250, quantity: 2 }] });
    const order = await prisma.onlineOrder.findUniqueOrThrow({ where: { externalId: 'woo:77804' }, include: { items: true } });
    const carrier = await prisma.carrier.create({ data: { name: 'Local refund', code: 'refund-test' } });
    const path = '/api/orders/' + order.id;
    assert.equal((await call(admin, path + '/ship', { carrierId: carrier.id })).status, 200);
    assert.equal((await call(admin, path + '/deliver', {})).status, 200);
    const items = [{ itemId: order.items[0].id, quantity: 1 }];
    const entry = await prisma.onlineReturn.create({ data: { orderId: order.id, source: 'WEBSITE', items } });
    const receive = () => call(admin, path + '/return', { items, requestId: entry.id, refundAmount: 0 });
    assert.deepEqual((await Promise.all([receive(), receive()])).map(r => r.status).sort(), [200,409]);
    const jobs = (targetId: string) => prisma.syncJob.count({ where: { type: 'PUSH_REFUND', targetId } });
    assert.equal(await jobs(entry.id), 0);
    const refund = () => call(admin, '/api/online-returns/' + entry.id + '/refund', { amount: 250, payment: paymentFor() });
    assert.equal((await refund()).status, 200);
    assert.equal((await refund()).status, 409);
    assert.equal(await jobs(entry.id), 1);
    assert.equal((await call(admin, path + '/return', { items, refundAmount: 125.5, payment: paymentFor() })).status, 200);
    const other = await prisma.onlineReturn.findFirstOrThrow({ where: { orderId: order.id, source: 'STAFF' } });
    assert.equal(await jobs(other.id), 1);
    assert.equal(await stockOf(model.M.id), 6);
    const savedFetch = globalThis.fetch;
    await setSetting('woo', { enabled:false, url:'https://example.test', consumerKey:'test', consumerSecret:'test', webhookSecret:'test' });
    try {
      const urls: string[] = [];
      globalThis.fetch = async (url, options) => {
        urls.push(String(url));
        const row = urls.length <= 2 ? entry : other;
        const amount = row === entry ? 25000 : 12550;
        assert.equal(String(url), 'https://example.test/wp-json/wc/v3/orders/77804/vero-refunds/' + row.seq);
        assert.deepEqual(JSON.parse(String(options?.body)), { currency:'EGP', amount_cents:amount, items:[{sku:model.M.sku,quantity:1}] });
        if (urls.length === 1) throw new Error('lost response');
        return Response.json({ refund_id: 99, amount_cents: amount, return_number: row.seq });
      };
      await assert.rejects(pushRefund(entry.id), /lost response/);
      assert.equal(await pushRefund(entry.id), 99);
      assert.equal(await pushRefund(other.id), 99);
      assert.equal(urls[0], urls[1]);
      assert.notEqual(urls[0], urls[2]);
    } finally {
      globalThis.fetch = savedFetch;
      await setSetting('woo', { enabled:false,url:'',consumerKey:'',consumerSecret:'',webhookSecret:'' });
    }
  });

  it('بعد إلغاء طلب ووكومرس يثبت المخزون النهائي حتى لو الموقع رجّع القطع تلقائيًا', async () => {
    const model = await makeModel('T-WOO-CANCEL', 300, 6);
    await prisma.product.update({where:{id:model.id},data:{wooId:445}});
    await prisma.variant.update({where:{id:model.M.id},data:{wooId:446}});
    const {handleOrderWebhook,pushOrderStatus} = await import('../src/services/woo.js');
    await handleOrderWebhook({id:4451,status:'processing',billing:{phone:'01002200220'},line_items:[{sku:model.M.sku,price:300,quantity:1}]});
    const order=await prisma.onlineOrder.findUniqueOrThrow({where:{externalId:'woo:4451'}});
    assert.equal(await stockOf(model.M.id),5);
    await call(admin,'/api/orders/'+order.id+'/cancel', {});
    assert.equal(await stockOf(model.M.id),6);
    const savedFetch=globalThis.fetch;
    const remote:unknown[]=[];
    await setSetting('woo',{enabled:false,url:'https://example.test',consumerKey:'test',consumerSecret:'test',webhookSecret:'test'});
    try {
      globalThis.fetch=async (_url,options)=>{
        remote.push(JSON.parse(String(options?.body)));
        return Response.json({});
      };
      await pushOrderStatus(order.id);
      assert.deepEqual(remote,[{status:'cancelled'},{manage_stock:true,stock_quantity:6}]);
    } finally {
      globalThis.fetch=savedFetch;
      await setSetting('woo',{enabled:false,url:'',consumerKey:'',consumerSecret:'',webhookSecret:''});
    }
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

  it('مسؤول الجرد: يضيف ويجرد ويشوف كل حاجة إلا سعر الشراء، وميبيعش ولا يشتري ولا يشوف تقارير', async () => {
    const stock = await login('stock@test.local');
    const made = await call(stock, '/api/products', { modelCode: 'R-1', name: 'من المخزن', price: 100, costPrice: 40, cells: cell });
    assert.equal(made.status, 201);
    assert.equal(made.data.costPrice, null);
    const seen = await makeModel('R-1C', 100, 2, 40);
    assert.equal((await call(stock, '/api/products?q=R-1C')).data[0].costPrice, null, 'سعر الشراء مخفي');
    assert.equal((await call(stock, `/api/products/${seen.id}`)).data.costPrice, null);
    assert.equal((await call(stock, `/api/variants/lookup?code=${seen.M.sku}`)).data.product.costPrice, null);
    // His edit must not wipe the cost he cannot see.
    assert.equal((await call(stock, `/api/products/${seen.id}`, { name: 'اسم جديد', costPrice: null }, 'PATCH')).status, 200);
    assert.equal(Number((await call(admin, `/api/products/${seen.id}`)).data.costPrice), 40);
    assert.equal((await call(stock, '/api/stocktakes')).status, 200);
    assert.equal((await call(stock, '/api/export/products.xlsx')).status, 200);
    for (const path of ['/api/sales', '/api/shifts/current', '/api/orders/counts', '/api/customers', '/api/suppliers', '/api/purchases', '/api/reports/stock', '/api/reports/valuation', '/api/export/sales.xlsx?from=2026-01-01&to=2026-01-02', '/api/users']) {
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

describe('الحسابات: الخزنة، الموردين، الآجل، الحجز', () => {
  let model: Awaited<ReturnType<typeof makeModel>>;
  let safe = '';
  let bank = '';
  const balanceOf = async (id: string) => (await call(admin, '/api/accounts')).data.accounts.find((row: any) => row.id === id).balance as number;
  /** The cashier's open till, as a manager sees it. */
  const cashierShift = async () => summarizeShift((await prisma.shift.findFirstOrThrow({ where: { closedAt: null, user: { email: 'cashier@test.local' } } })).id);
  const customerOf = async (phone: string) => (await call(admin, `/api/customers/lookup?phone=${phone}`)).data;

  before(async () => {
    model = await makeModel('A-100', 400, 20, 150);
    if (!(await call(admin, '/api/shifts/current')).data) await call(admin, '/api/shifts/open', { openingCash: 0 });
    safe = (await call(admin, '/api/accounts', { name: 'خزنة الاختبار', type: 'SAFE', openingBalance: 1000 })).data.id;
    bank = (await call(admin, '/api/accounts', { name: 'بنك الاختبار', type: 'BANK' })).data.id;
    await call(admin, '/api/settings/accounts', { safe, CARD: bank, WALLET: null, INSTAPAY: null }, 'PUT');
  });

  it('الخزنة: إيداع وسحب وتحويل، والسحب أكتر من الرصيد بيترفض، والكاشير مبيشوفش الأرصدة', async () => {
    assert.equal(await balanceOf(safe), 1000);
    assert.equal((await call(admin, `/api/accounts/${safe}/entries`, { direction: 'OUT', amount: 5000, note: 'سحب كبير' })).status, 409);
    assert.equal((await call(admin, `/api/accounts/${safe}/entries`, { direction: 'IN', amount: 500, note: 'إيداع المالك' })).status, 201);
    assert.equal((await call(admin, '/api/accounts/transfer', { fromId: safe, toId: bank, amount: 300 })).status, 201);
    assert.equal(await balanceOf(safe), 1200);
    assert.equal(await balanceOf(bank), 300);
    const seen = await call(cashier, '/api/accounts');
    assert.equal(seen.status, 200);
    assert.equal(seen.data.accounts[0].balance, null);
    assert.equal((await call(cashier, `/api/accounts/${safe}/entries`, { direction: 'IN', amount: 1, note: 'محاولة' })).status, 403);
  });

  it('كشف حساب المورد: رصيد افتتاحي، فاتورة، مرتجع، سداد من الخزنة — والرصيد بعد كل حركة', async () => {
    const supplier = (await call(admin, '/api/suppliers', { name: 'مصنع الكشف', openingBalance: 200 })).data;
    const purchase = await call(admin, '/api/purchases', { supplierId: supplier.id, paid: 100, accountId: safe, items: [{ variantId: model.M.id, quantity: 5, unitCost: 100 }] });
    assert.equal(purchase.status, 201);
    assert.equal(await balanceOf(safe), 1100);
    const item = (await call(admin, '/api/purchases')).data[0].items[0];
    await call(admin, `/api/purchases/${purchase.data.id}/return`, { items: [{ itemId: item.id, quantity: 1 }] });
    assert.equal((await call(admin, `/api/suppliers/${supplier.id}/payments`, { amount: 99999, accountId: safe })).status, 409, 'الخزنة مفيهاش');
    assert.equal((await call(admin, `/api/suppliers/${supplier.id}/payments`, { amount: 250, accountId: safe, note: 'دفعة' })).status, 201);
    assert.equal(await balanceOf(safe), 850);

    const statement = (await call(admin, `/api/suppliers/${supplier.id}/statement`)).data;
    assert.equal(statement.opening, 200);
    // 200 + 500 invoice − 100 paid with it − 100 returned − 250 paid
    assert.equal(statement.closing, 250);
    assert.equal(statement.rows.at(-1).balance, 250);
    assert.equal((await call(admin, '/api/suppliers')).data.find((row: any) => row.id === supplier.id).balance, 250);

    const aging = (await call(admin, '/api/reports/supplier-aging')).data;
    const row = aging.rows.find((entry: any) => entry.id === supplier.id);
    assert.equal(row.balance, 250);
    assert.equal(row.d30, 250);

    const file = await call(admin, `/api/export/supplier-statement.xlsx?id=${supplier.id}`);
    assert.equal(file.status, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.data);
    assert.equal(workbook.worksheets[0].lastRow!.getCell(5).value, 250);
  });

  it('الدفع بأكتر من طريقة: الكارت بيدخل البنك، والوردية بتفصّل كل طريقة', async () => {
    const before = await balanceOf(bank);
    const was = (await call(admin, '/api/shifts/current')).data.sales.byMethod;
    const bad = await call(admin, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }], paymentMethod: 'CASH', payments: [{ method: 'CASH', amount: 100 }, { method: 'CARD', amount: 200 }] });
    assert.equal(bad.status, 400, 'المجموع لازم يساوي الفاتورة');
    const sale = await call(admin, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }], paymentMethod: 'CASH', paid: 150, payments: [{ method: 'CASH', amount: 100 }, { method: 'CARD', amount: 300 }] });
    assert.equal(sale.status, 201);
    assert.equal(sale.data.paymentMethod, 'CARD');
    assert.equal(Number(sale.data.paid) - Number(sale.data.total), 50, 'الباقي للعميل');
    assert.equal(sale.data.payments.length, 2);
    assert.equal(await balanceOf(bank), before + 300);
    const shift = (await call(admin, '/api/shifts/current')).data;
    assert.equal(shift.sales.byMethod.CASH - was.CASH, 100);
    assert.equal(shift.sales.byMethod.CARD - was.CARD, 300);
  });

  it('البيع الآجل: محتاج عميل، الكاشير جوه الحد بس، والتحصيل بيقفل الحساب وبيدخل الدرج', async () => {
    await call(cashier, '/api/shifts/open', { openingCash: 0 });
    const item = [{ variantId: model.L.id, quantity: 1 }];
    assert.equal((await call(cashier, '/api/sales', { items: item, paymentMethod: 'CREDIT' })).status, 400, 'من غير عميل');
    const who = { customerName: 'عميل آجل', customerPhone: '01011112222' };
    assert.equal((await call(cashier, '/api/customers', { name: who.customerName, phone: who.customerPhone })).status, 201);
    assert.equal((await call(cashier, '/api/customers', { name: who.customerName, phone: who.customerPhone })).status, 409);
    assert.equal((await call(cashier, '/api/sales', { items: item, paymentMethod: 'CREDIT', ...who })).status, 403, 'ملوش حد آجل');
    const customer = await customerOf('01011112222');
    assert.equal((await call(cashier, `/api/customers/${customer.id}`, { name: 'عميل آجل', creditLimit: 9999 }, 'PATCH')).status, 403);
    assert.equal((await call(admin, `/api/customers/${customer.id}`, { name: 'عميل آجل', creditLimit: 500 }, 'PATCH')).status, 200);
    const sale = await call(cashier, '/api/sales', { items: item, paymentMethod: 'CREDIT', ...who });
    assert.equal(sale.status, 201);
    assert.equal((await customerOf('01011112222')).balance, 400);
    assert.equal((await call(cashier, '/api/sales', { items: item, paymentMethod: 'CREDIT', ...who })).status, 403, 'هيعدّي الحد');
    // Part cash, part on account stays inside the limit.
    assert.equal((await call(cashier, '/api/sales', { items: item, paymentMethod: 'CASH', payments: [{ method: 'CASH', amount: 300 }, { method: 'CREDIT', amount: 100 }], ...who })).status, 201);
    assert.equal((await customerOf('01011112222')).balance, 500);

    const paid = await call(cashier, `/api/customers/${customer.id}/payments`, { amount: 350, method: 'CASH' });
    assert.equal(paid.status, 201);
    assert.equal(paid.data.balance, 150);
    const shift = await cashierShift();
    assert.equal(shift.collections.cash, 350);
    assert.equal(shift.sales.byMethod.CREDIT, 500);
    assert.equal(shift.expectedCash, 300 + 350, 'كاش الفاتورة + التحصيل');
    assert.equal((await call(cashier, `/api/customers/${customer.id}/payments`, { amount: 10, method: 'CASH', direction: 'OUT' })).status, 400, 'مفيش رصيد يترد');

    const statement = (await call(cashier, `/api/customers/${customer.id}/statement`)).data;
    assert.equal(statement.closing, 150);
    assert.equal(statement.rows.length, 3);
    assert.equal((await call(admin, '/api/customers')).data.find((row: any) => row.id === customer.id).balance, 150);

    // A credit invoice returned on account lowers what is owed, no cash leaves the till.
    const back = await call(admin, `/api/sales/${sale.data.id}/return`, { items: [{ itemId: sale.data.items[0].id, quantity: 1 }], method: 'CREDIT' });
    assert.equal(back.status, 200);
    assert.equal((await customerOf('01011112222')).balance, -250);
  });

  it('الحجز بعربون: القطعة بتتشال من الرف، والتسليم بيخصم العربون، والإلغاء بيرجّع القطعة والعربون', async () => {
    const stock = await stockOf(model.M.id);
    const who = { customerName: 'عميل حجز', customerPhone: '01033334444' };
    const held = await call(cashier, '/api/reservations', { items: [{ variantId: model.M.id, quantity: 2 }], deposit: 300, method: 'CASH', ...who });
    assert.equal(held.status, 201);
    assert.equal(Number(held.data.total), 800);
    assert.equal(await stockOf(model.M.id), stock - 2);
    assert.equal((await customerOf('01033334444')).balance, -300);

    const done = await call(cashier, `/api/reservations/${held.data.id}/complete`, { method: 'CASH' });
    assert.equal(done.status, 201);
    assert.equal(Number(done.data.total), 800);
    assert.deepEqual(done.data.payments.map((row: any) => [row.method, Number(row.amount)]).sort(), [['CASH', 500], ['CREDIT', 300]]);
    assert.equal(await stockOf(model.M.id), stock - 2, 'المخزون مخصوم مرة واحدة');
    assert.equal((await customerOf('01033334444')).balance, 0);
    assert.equal((await call(cashier, `/api/reservations/${held.data.id}/complete`, { method: 'CASH' })).status, 409);

    const second = await call(cashier, '/api/reservations', { items: [{ variantId: model.M.id, quantity: 1 }], deposit: 100, method: 'CASH', ...who });
    const cancelled = await call(cashier, `/api/reservations/${second.data.id}/cancel`, { refund: true, method: 'CASH' });
    assert.equal(cancelled.data.refunded, 100);
    assert.equal(await stockOf(model.M.id), stock - 2);
    assert.equal((await customerOf('01033334444')).balance, 0);
    assert.equal((await call(cashier, '/api/reservations?status=OPEN')).data.length, 0);
  });

  it('تقفيل الوردية بتوريد للخزنة', async () => {
    const before = await balanceOf(safe);
    const expected = (await cashierShift()).expectedCash;
    assert.equal((await call(cashier, '/api/shifts/current/close', { countedCash: expected, depositTo: safe, depositAmount: expected + 1 })).status, 400);
    const closed = await call(cashier, '/api/shifts/current/close', { countedCash: expected, depositTo: safe });
    assert.equal(closed.status, 200);
    assert.equal(await balanceOf(safe), before + expected);
  });
});

describe('الأصناف والولاء والعمولات والتقارير', () => {
  let model: Awaited<ReturnType<typeof makeModel>>;
  const today = new Date().toLocaleDateString('en-CA');
  const range = `from=${today}&to=${today}`;

  before(async () => {
    model = await makeModel('B-100', 500, 10, 200);
    if (!(await call(admin, '/api/shifts/current')).data) await call(admin, '/api/shifts/open', { openingCash: 0 });
  });

  it('الماركة والموسم وحد إعادة الطلب: بيتحفظوا ويتفلتروا، والنواقص بتحترم حد الموديل', async () => {
    assert.equal((await call(admin, `/api/products/${model.id}`, { brand: 'VERO', season: 'شتاء 2026', reorderLevel: 12 }, 'PATCH')).status, 200);
    assert.equal((await call(admin, '/api/products?brand=VERO')).data.length, 1);
    assert.equal((await call(admin, '/api/products?season=صيف')).data.length, 0);
    const facets = (await call(admin, '/api/products/facets')).data;
    assert.deepEqual(facets.brands, ['VERO']);
    assert.deepEqual(facets.seasons, ['شتاء 2026']);
    const stock = await login('stock@test.local');
    const reorder = await call(stock, '/api/reports/reorder');
    assert.equal(reorder.status, 200);
    const row = reorder.data.find((entry: any) => entry.id === model.id);
    assert.equal(row.level, 12);
    assert.equal(row.variants.length, 2);
    await call(admin, `/api/products/${model.id}`, { reorderLevel: 2 }, 'PATCH');
    assert.equal((await call(stock, '/api/reports/reorder')).data.find((entry: any) => entry.id === model.id), undefined);
  });

  it('التالف والهدايا بيخصموا المخزون ويظهروا في تقرير الأرباح بالتكلفة', async () => {
    const before = (await call(admin, `/api/reports/period?${range}`)).data;
    assert.equal((await call(cashier, `/api/products/${model.id}/writeoff`, { reason: 'DAMAGE', items: [{ variantId: model.M.id, quantity: 1 }] })).status, 403);
    assert.equal((await call(admin, `/api/products/${model.id}/writeoff`, { reason: 'DAMAGE', items: [{ variantId: model.M.id, quantity: 99 }] })).status, 409);
    const done = await call(admin, `/api/products/${model.id}/writeoff`, { reason: 'DAMAGE', note: 'قطع في القماش', items: [{ variantId: model.M.id, quantity: 2 }] });
    assert.equal(done.status, 201);
    await call(admin, `/api/products/${model.id}/writeoff`, { reason: 'GIFT', items: [{ variantId: model.L.id, quantity: 1 }] });
    assert.equal(await stockOf(model.M.id), 8);
    const after = (await call(admin, `/api/reports/period?${range}`)).data;
    assert.equal(after.writeOffs.damage - before.writeOffs.damage, 400);
    assert.equal(after.writeOffs.gift - before.writeOffs.gift, 200);
    assert.equal(money2(before.netProfit - after.netProfit), 600);
  });

  it('نقاط الولاء: بتتكسب بالشراء، بتتصرف كخصم، وبترجع مع المرتجع', async () => {
    const who = { customerName: 'عميل نقاط', customerPhone: '01055556666' };
    const item = [{ variantId: model.L.id, quantity: 1 }];
    assert.equal((await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', redeemPoints: 5, ...who })).status, 400, 'الولاء مقفول');
    assert.equal((await call(cashier, '/api/settings/loyalty', { enabled: true, spendPerPoint: 10, pointValue: 1, minRedeem: 20 }, 'PUT')).status, 403);
    assert.equal((await call(admin, '/api/settings/loyalty', { enabled: true, spendPerPoint: 10, pointValue: 1, minRedeem: 20 }, 'PUT')).status, 200);
    const first = await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', ...who });
    assert.equal(first.data.pointsEarned, 50);
    const points = async () => (await call(admin, '/api/customers/lookup?phone=01055556666')).data.points;
    assert.equal(await points(), 50);
    assert.equal((await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', redeemPoints: 10, ...who })).status, 400, 'أقل من الحد الأدنى');
    assert.equal((await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', redeemPoints: 60, ...who })).status, 400, 'أكتر من اللي معاه');
    const second = await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', redeemPoints: 40, ...who });
    assert.equal(second.status, 201);
    assert.equal(Number(second.data.total), 460);
    assert.equal(await points(), 50 - 40 + 46);
    await call(admin, `/api/sales/${second.data.id}/return`, { items: [{ itemId: second.data.items[0].id, quantity: 1 }] });
    assert.equal(await points(), 10);
    await call(admin, '/api/settings/loyalty', { enabled: false, spendPerPoint: 10, pointValue: 1, minRedeem: 20 }, 'PUT');
  });

  it('العمولات: الفاتورة بتتحسب للبائع المختار، والعمولة = صافي مبيعاته × نسبته', async () => {
    const staff = (await call(cashier, '/api/staff')).data;
    const seller = staff.find((row: any) => row.name === 'مخزن');
    assert.equal((await call(admin, `/api/users/${seller.id}`, { commissionPercent: 2 }, 'PATCH')).data.commissionPercent, '2');
    const sale = await call(admin, '/api/sales', { items: [{ variantId: model.M.id, quantity: 2 }], paymentMethod: 'CASH', sellerId: seller.id });
    assert.equal(sale.data.seller.name, 'مخزن');
    await call(admin, `/api/sales/${sale.data.id}/return`, { items: [{ itemId: sale.data.items[0].id, quantity: 1 }] });
    const report = (await call(admin, `/api/reports/commissions?${range}`)).data;
    const row = report.rows.find((entry: any) => entry.id === seller.id);
    assert.equal(row.net, 500);
    assert.equal(row.commission, 10);
    assert.equal((await call(cashier, `/api/reports/commissions?${range}`)).status, 403);
  });

  it('تقرير المبيعات وتقييم المخزون', async () => {
    const sales = (await call(admin, `/api/reports/sales?${range}`)).data;
    const top = sales.models.find((entry: any) => entry.modelCode === 'B-100');
    assert.ok(top.pieces >= 2);
    assert.equal(top.profit, money2(top.revenue - top.cost));
    assert.ok(sales.brands.some((entry: any) => entry.name === 'VERO'));
    assert.ok(sales.sellers.some((entry: any) => entry.name === 'مخزن'));
    assert.equal(sales.hours.length, 24);
    assert.ok(sales.methods.some((entry: any) => entry.method === 'CREDIT'));

    const valuation = (await call(admin, '/api/reports/valuation')).data;
    const row = valuation.models.find((entry: any) => entry.modelCode === 'B-100');
    const pieces = (await stockOf(model.M.id)) + (await stockOf(model.L.id));
    assert.equal(row.pieces, pieces);
    assert.equal(row.cost, pieces * 200);
    assert.equal(row.retail, pieces * 500);
    assert.ok(valuation.cost > 0 && valuation.retail > valuation.cost);
  });

  it('شروط المرتجع بتاعة المحل: مدة الاسترجاع، استبدال بس، والمدير يقدر يعدّيها', async () => {
    const terms = (changes: object) => call(admin, '/api/settings/returns', { exchangeDays: 14, refundAllowed: true, refundDays: 14, discountedReturnable: true, ...changes }, 'PUT');
    if (!(await call(cashier, '/api/shifts/current')).data) await call(cashier, '/api/shifts/open', { openingCash: 0 });
    const sold = await call(cashier, '/api/sales', { items: [{ variantId: model.L.id, quantity: 2 }], paymentMethod: 'CASH' });
    assert.equal(sold.status, 201);
    const line = sold.data.items[0].id;
    const back = (token: string) => call(token, `/api/sales/${sold.data.id}/return`, { items: [{ itemId: line, quantity: 1 }] });

    await terms({ refundAllowed: false });
    const refused = await back(cashier);
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /استبدال بس/);

    await terms({ refundDays: 3 });
    await prisma.sale.update({ where: { id: sold.data.id }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } });
    const late = await back(cashier);
    assert.equal(late.status, 400);
    assert.match(late.data.error, /خلال 3 يوم/);
    assert.equal((await back(admin)).status, 200, 'المدير بيعدّي الشروط');

    await terms({});
    assert.equal((await back(cashier)).status, 200);
  });

  it('شاشة العميل: من غير دخول، ومن غير أعداد ولا تكلفة', async () => {
    const response = await fetch(`${base}/api/showroom`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.products.length > 0);
    const text = JSON.stringify(body);
    assert.ok(!/quantity|costPrice|unitCost/.test(text), 'مفيش أعداد ولا تكلفة');
    assert.ok(body.products.every((piece: any) => piece.colors.length > 0 && ['top', 'bottom', 'layer', 'suit', 'shoes', 'extra'].includes(piece.slot)));
  });

  it('الطقم على موديل: مقفول من غير مفتاح، صورة واحدة لكل طقم، وحد يومي', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const asked: any[] = [];
    const service = http.createServer((req, res) => {
      if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'image/png' }).end(png);
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        asked.push({ key: req.headers['x-goog-api-key'], body: JSON.parse(raw) });
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ output_image: { mime_type: 'image/png', data: png.toString('base64') } }));
      });
    });
    await new Promise<void>((resolve) => service.listen(0, resolve));
    const mock = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
    process.env.TRYON_API_URL = `${mock}/interactions`;
    try {
      const piece = async (code: string, category: string, image: string | null) => {
        const made = await makeModel(code, 400, 3);
        const id = await prisma.$transaction((tx) => categoryAt(tx, [category]));
        await prisma.product.update({ where: { id: made.id }, data: { categoryId: id, images: image ? [image] : [] } });
        return made.id;
      };
      const shirt = await piece('TRY-SHIRT', 'قمصان', `${mock}/shirt.png`);
      const shirt2 = await piece('TRY-SHIRT2', 'قمصان', `${mock}/shirt2.png`);
      const trousers = await piece('TRY-PANTS', 'بناطيل', `${mock}/pants.png`);
      const bare = await piece('TRY-SHORT', 'شورتات', null);
      const look = (ids: string[]) => call(null, '/api/showroom/look', { ids });

      assert.equal((await call(null, '/api/showroom')).data.tryOn, false);
      assert.equal((await look([shirt, trousers])).status, 404, 'مقفول لحد ما المحل يشغّله');
      assert.equal((await call(cashier, '/api/settings/tryon')).status, 403);
      assert.equal((await call(admin, '/api/settings/tryon', { enabled: true, model: 'gemini-nano-banana-2.1', figure: 'man', dailyLimit: 2 }, 'PUT')).status, 400, 'مفيش تشغيل من غير مفتاح');
      const saved = await call(admin, '/api/settings/tryon', { enabled: true, apiKey: 'test-key', model: 'gemini-nano-banana-2.1', figure: 'man', dailyLimit: 2 }, 'PUT');
      assert.equal(saved.status, 200);
      assert.ok(saved.data.hasApiKey && !('apiKey' in saved.data), 'المفتاح مبيرجعش');
      assert.equal((await call(null, '/api/showroom')).data.tryOn, true);

      const first = await look([trousers, shirt]);
      assert.equal(first.status, 200);
      assert.match(first.data.image, /\/uploads\/looks\/[a-f0-9]{32}\.png$/);
      assert.equal(asked.length, 1);
      assert.equal(asked[0].key, 'test-key');
      assert.equal(asked[0].body.input.filter((part: any) => part.type === 'image').length, 2);
      assert.match(asked[0].body.input[0].text, /Image 1: the shirt or top\. Image 2: the trousers/);
      assert.equal((await fetch(first.data.image)).status, 200, 'الصورة محفوظة وبتتفتح');

      const again = await look([shirt, trousers]);
      assert.equal(again.data.image, first.data.image);
      assert.equal(asked.length, 1, 'نفس الطقم مبيتدفعش فيه مرتين');

      assert.equal((await look([shirt, shirt2])).status, 400, 'قميصين مش طقم');
      assert.equal((await look([shirt, bare])).status, 422, 'قطعة من غير صورة');
      assert.equal((await look([shirt2, trousers])).status, 200);
      const over = await look([shirt2]);
      assert.equal(over.status, 429, 'الحد اليومي');
      assert.equal(asked.length, 2);
      assert.equal((await call(admin, '/api/settings/tryon')).data.today, 2);
    } finally {
      service.close();
      delete process.env.TRYON_API_URL;
      await setSetting('tryon', { enabled: false, apiKey: '', model: 'gemini-nano-banana-2.1', figure: 'man', dailyLimit: 100 });
      const looks = await prisma.lookImage.findMany();
      for (const row of looks) await fs.rm(path.join(UPLOADS_DIR, row.image.replace('/uploads/', '')), { force: true });
    }
  });

  it('استبدال صنف بصنف أرخص: الفرق يترد كاش أو إنستاباي، ويظهر في الفاتورة والوردية وتقرير اليوم', async () => {
    if (!(await call(cashier, '/api/shifts/current')).data) await call(cashier, '/api/shifts/open', { openingCash: 0 });
    const shiftId = (await call(cashier, '/api/shifts/current')).data.id;
    const dear = await makeModel('EX-DEAR', 500, 4);
    const cheap = await makeModel('EX-CHEAP', 300, 4);
    const sell = async () => (await call(cashier, '/api/sales', { items: [{ variantId: dear.M.id, quantity: 1 }], paymentMethod: 'CASH' })).data;
    const before = await summarizeShift(shiftId);

    const first = await sell();
    const byTransfer = await call(cashier, `/api/sales/${first.id}/exchange`, {
      returns: [{ itemId: first.items[0].id, quantity: 1 }],
      items: [{ variantId: cheap.M.id, quantity: 1 }],
      paymentMethod: 'CASH',
      refundMethod: 'INSTAPAY',
      reason: 'المقاس غير مناسب',
    });
    assert.equal(byTransfer.status, 201);
    assert.deepEqual([byTransfer.data.credit, Number(byTransfer.data.sale.total), byTransfer.data.refundDue], [500, 0, 200]);
    const took = byTransfer.data.sale.tookBack;
    assert.equal(took.sale.createdAt, first.createdAt);
    assert.ok(Date.parse(took.createdAt) >= Date.parse(first.createdAt));
    assert.deepEqual([Number(took.amount), took.method, took.sale.seq, took.pieces], [200, 'INSTAPAY', first.seq, 1]);
    assert.deepEqual(took.items, [{ name: 'موديل EX-DEAR', color: 'أسود', size: 'M', quantity: 1, value: 500 }]);

    const second = await sell();
    const byCash = await call(cashier, `/api/sales/${second.id}/exchange`, { returns: [{ itemId: second.items[0].id, quantity: 1 }], items: [{ variantId: cheap.L.id, quantity: 1 }], paymentMethod: 'CASH', refundMethod: 'CASH' });
    assert.equal(byCash.data.sale.tookBack.method, 'CASH');

    const after = await summarizeShift(shiftId);
    assert.equal(after.refunds.byMethod.INSTAPAY - before.refunds.byMethod.INSTAPAY, 200);
    assert.equal(after.refunds.byMethod.CASH - before.refunds.byMethod.CASH, 200);
    assert.equal(after.exchanges.count - before.exchanges.count, 2);
    assert.equal(after.exchanges.value - before.exchanges.value, 600);
    // Two cash sales of 500 came in; only the cash refund left the drawer.
    assert.equal(after.expectedCash - before.expectedCash, 1000 - 200);

    const original = (await call(cashier, `/api/sales?q=${first.seq}`)).data.find((sale: any) => sale.id === first.id);
    if (original) assert.equal(original.returns.at(-1).exchangeSale.seq, byTransfer.data.sale.seq);
    const day = (await call(admin, `/api/reports/daily?date=${new Date().toLocaleDateString('en-CA')}`)).data;
    assert.ok(day.exchanges.count >= 2);
    assert.ok(day.refunds.byMethod.find((row: any) => row.key === 'INSTAPAY').total >= 200);
    const journal = await call(admin, '/api/accounting/journal');
    if (journal.status === 200) assert.ok(JSON.stringify(journal.data).includes('رد فرق استبدال'), 'القيد باسمه في اليومية');
  });

  it('مرتجع صنف واحد من فاتورة فيها صنفين: المخزون يرجع، الدرج ينقص، والسبب يتسجل', async () => {
    if (!(await call(cashier, '/api/shifts/current')).data) await call(cashier, '/api/shifts/open', { openingCash: 0 });
    const stock = async (id: string) => (await prisma.variant.findUniqueOrThrow({ where: { id } })).quantity;
    const shiftId = (await call(cashier, '/api/shifts/current')).data.id;
    const drawer = async () => (await summarizeShift(shiftId)).expectedCash;
    const before = { M: await stock(model.M.id), L: await stock(model.L.id) };
    const cashBefore = await drawer();
    const sold = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }, { variantId: model.L.id, quantity: 1 }], paymentMethod: 'CASH' });
    assert.equal(sold.status, 201);
    const lineM = sold.data.items.find((item: any) => item.size === 'M');
    const cashAfterSale = await drawer();
    assert.equal(cashAfterSale, cashBefore + Number(sold.data.total));

    const duplicate = await call(cashier, `/api/sales/${sold.data.id}/return`, { items: Array(2).fill({ itemId: lineM.id, quantity: 1 }) });
    assert.equal(duplicate.status, 400);
    assert.equal(await drawer(), cashAfterSale);
    const submit = () => call(cashier, `/api/sales/${sold.data.id}/return`, { items: [{ itemId: lineM.id, quantity: 1 }], reason: 'المقاس غير مناسب' });
    const results = await Promise.all([submit(), submit()]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
    const back = results.find(r => r.status === 200)!;
    assert.equal(back.status, 200);
    assert.equal(await stock(model.M.id), before.M, 'القطعة المرتجعة رجعت للمخزون');
    assert.equal(await stock(model.L.id), before.L - 1, 'الصنف التاني فضل مبيوع');
    const cashAfterReturn = await drawer();
    assert.equal(cashAfterReturn, cashAfterSale - Number(lineM.unitPrice), 'قيمة المرتجع اتخصمت من الدرج');

    const record = await prisma.saleReturn.findFirstOrThrow({ where: { saleId: sold.data.id } });
    assert.equal(back.data.returnId, record.id);
    const link = `/api/sales/invoice/${sold.data.seq}`;
    assert.equal((await call(null, link)).status, 401);
    const invoice = await call(cashier, link);
    assert.equal(invoice.data.id, sold.data.id);
    assert.equal(invoice.data.returns[0].id, record.id);
    assert.equal(invoice.data.returns[0].items[0].size, 'M');
    assert.equal(invoice.data.returns[0].createdAt, record.createdAt.toISOString());
    assert.equal(record.reason, 'المقاس غير مناسب');
    assert.equal(record.pieces, 1);
    assert.equal(Number(record.amount), Number(lineM.unitPrice));
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { refId: sold.data.id, reason: 'SALE_RETURN' } });
    assert.equal(move.note, 'المقاس غير مناسب');
    const again = await call(cashier, `/api/sales/${sold.data.id}/return`, { items: [{ itemId: lineM.id, quantity: 1 }], reason: 'تجربة' });
    assert.equal(again.status, 400, 'القطعة مش بترجع مرتين');
  });
});

describe('التنبيهات وعملاء الشهر وسعر الموقع', () => {
  it('التنبيهات: موديل عليه طلب، موديل قرب يخلص، وعملاء النهارده', async () => {
    const hot = await makeModel('N-100', 300, 6); // 12 pieces
    const cashierToken = cashier;
    const first = await call(admin, '/api/sales', { items: [{ variantId: hot.M.id, quantity: 5 }], paymentMethod: 'CASH', customerName: 'عميل التنبيه', customerPhone: '01000077001' });
    assert.equal(first.status, 201);
    assert.equal(first.data.items[0].unitCost, undefined, 'التكلفة مش بتتبعت مع الفاتورة');
    let alerts = (await call(admin, '/api/alerts')).data;
    const fast = alerts.fast.find((row: any) => row.modelCode === 'N-100');
    assert.equal(fast.sold, 5);
    assert.equal(fast.pieces, 7);
    assert.equal(alerts.low.find((row: any) => row.modelCode === 'N-100'), undefined);
    assert.ok(alerts.customers.newToday.some((row: any) => row.phone === '01000077001'));
    assert.ok(!alerts.customers.returningToday.some((row: any) => row.phone === '01000077001'), 'عميل جديد النهارده مش راجع');

    await call(admin, '/api/sales', { items: [{ variantId: hot.L.id, quantity: 3 }], paymentMethod: 'CASH' });
    alerts = (await call(admin, '/api/alerts')).data;
    assert.equal(alerts.low.find((row: any) => row.modelCode === 'N-100').pieces, 4);

    // A customer from an earlier day who buys today is a returning one.
    const old = await prisma.customer.create({ data: { name: 'عميلة قديمة', phone: '01000077002', createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    await call(admin, '/api/sales', { items: [{ variantId: hot.M.id, quantity: 1 }], paymentMethod: 'CASH', customerPhone: old.phone, customerName: old.name });
    alerts = (await call(admin, '/api/alerts')).data;
    const back = alerts.customers.returningToday.find((row: any) => row.phone === old.phone);
    assert.equal(back.today, 300);

    // Stock that has not moved: an old model nobody bought.
    const idle = await makeModel('N-200', 100, 4);
    await prisma.product.update({ where: { id: idle.id }, data: { createdAt: new Date(Date.now() - 90 * 86_400_000) } });
    alerts = (await call(admin, '/api/alerts')).data;
    assert.ok(alerts.stale.some((row: any) => row.modelCode === 'N-200'));
    assert.ok(!alerts.stale.some((row: any) => row.modelCode === 'N-100'));

    // Each account gets its own part.
    const stock = await login('stock@test.local');
    const forStock = (await call(stock, '/api/alerts')).data;
    assert.equal(forStock.customers, null);
    assert.ok(forStock.low.length > 0);
    const forCashier = (await call(cashierToken, '/api/alerts')).data;
    assert.equal(forCashier.low.length, 0);
    assert.ok(forCashier.customers.newToday.length > 0);
  });

  it('تقرير العملاء الجدد في الشهر واللي رجعوا اشتروا', async () => {
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const report = (await call(admin, `/api/reports/customers?month=${month}`)).data;
    assert.equal(report.months.length, 12);
    assert.ok(report.added.some((row: any) => row.phone === '01000077001' && row.invoices === 1 && row.spent === 1500));
    assert.equal(report.months[11].count, report.added.length);
    // Created 40 days ago: returning only if that was before this month.
    const wasBefore = new Date(Date.now() - 40 * 86_400_000) < new Date(now.getFullYear(), now.getMonth(), 1);
    assert.equal(report.returning.some((row: any) => row.phone === '01000077002'), wasBefore);
    assert.equal((await call(cashier, `/api/reports/customers?month=${month}`)).status, 403);
  });

  it('النقط على طلبات الموقع بعد قفل الطلب، والكوبون بيتحط في طابور الموقع', async () => {
    const model = await makeModel('N-400', 250, 4);
    await call(admin, '/api/settings/loyalty', { enabled: true, spendPerPoint: 100, pointValue: 1, minRedeem: 20 }, 'PUT');
    const order = await call(admin, '/api/orders', { customerName: 'عميلة الموقع', phone: '01000077003', address: 'شارع التجربة', items: [{ variantId: model.M.id, quantity: 3 }] });
    assert.equal(order.status, 201);
    const pointsNow = async () => (await prisma.customer.findUniqueOrThrow({ where: { phone: '01000077003' } })).points;
    assert.equal(await pointsNow(), 0, 'مفيش نقط قبل ما فترة المرتجع تخلص');
    // One piece came back; the window has ended.
    await prisma.onlineOrderItem.update({ where: { id: order.data.items[0].id }, data: { returnedQty: 1 } });
    await prisma.onlineOrder.update({ where: { id: order.data.id }, data: { status: 'PARTIALLY_RETURNED', returnDeadline: new Date(Date.now() - 1000) } });
    assert.equal(await closeExpiredOrders(), 1);
    assert.equal(await pointsNow(), 5, 'قطعتين × 250 = 500 ج.م = 5 نقط');
    assert.equal(await closeExpiredOrders(), 0);
    assert.equal(await pointsNow(), 5);
    await call(admin, '/api/settings/loyalty', { enabled: false, spendPerPoint: 100, pointValue: 1, minRedeem: 20 }, 'PUT');

    const coupon = await call(admin, '/api/coupons', { code: 'web10', type: 'PERCENT', value: 10, minTotal: 0 });
    assert.equal(coupon.status, 201);
    assert.equal(await prisma.syncJob.count({ where: { type: 'PUSH_COUPON', targetId: coupon.data.id } }), 1);
  });

  it('سعر الموقع بيتحفظ لوحده من غير ما يغيّر سعر المحل', async () => {
    const model = await makeModel('N-300', 400, 2);
    const saved = await call(admin, `/api/products/${model.id}`, { webPrice: 450 }, 'PATCH');
    assert.equal(Number(saved.data.webPrice), 450);
    assert.equal(Number(saved.data.price), 400);
    assert.equal((await call(admin, `/api/products/${model.id}`, { webPrice: null }, 'PATCH')).data.webPrice, null);
  });
});


const money2 = (value: number) => Math.round(value * 100) / 100;

describe('الدورة المحاسبية', () => {
  const get = (path: string) => call(admin, `/api/accounting/${path}`);

  it('كل القيود متزنة، والميزانية متزنة، والحسابات مطابقة لشاشاتها', async () => {
    const journal = (await get('journal')).data;
    assert.ok(journal.count > 20);
    for (const entry of journal.entries) {
      const gap = entry.lines.reduce((sum: number, line: any) => sum + line.debit - line.credit, 0);
      assert.ok(Math.abs(gap) < 0.01, `قيد مش متزن: ${entry.memo}`);
    }
    const trial = (await get('trial-balance')).data;
    assert.equal(trial.totals.debit, trial.totals.credit);
    assert.equal(trial.totals.closingDebit, trial.totals.closingCredit);
    const sheet = (await get('balance-sheet')).data;
    assert.ok(Math.abs(sheet.totals.assets - sheet.totals.liabilities - sheet.totals.equity) < 0.01, 'الأصول = الالتزامات + حقوق الملكية');

    const chart = (await get('chart')).data;
    const balanceOf = (key: string) => chart.find((row: any) => row.key === key)?.balance ?? 0;
    // Each control account says what its own screen says.
    for (const account of (await call(admin, '/api/accounts')).data.accounts) assert.equal(balanceOf(`TREASURY:${account.id}`), account.balance, account.name);
    const open = await prisma.shift.findMany({ where: { closedAt: null } });
    let drawers = 0;
    for (const shift of open) drawers += (await summarizeShift(shift.id)).expectedCash;
    assert.ok(Math.abs(balanceOf('TILL') - drawers) < 0.01, 'الدرج');
    const customers = (await call(admin, '/api/customers')).data;
    assert.ok(Math.abs(balanceOf('CUSTOMERS') - customers.reduce((sum: number, row: any) => sum + row.balance, 0)) < 0.01, 'العملاء');
    const suppliers = (await call(admin, '/api/suppliers')).data;
    assert.ok(Math.abs(balanceOf('SUPPLIERS') - suppliers.reduce((sum: number, row: any) => sum + row.balance, 0)) < 0.01, 'الموردين');
    const valuation = (await call(admin, '/api/reports/valuation')).data;
    assert.ok(balanceOf('INVENTORY') >= valuation.cost - 0.01, 'المخزون بالتكلفة (ومعاه المحجوز)');

    const income = (await get('income')).data;
    assert.equal(income.net, Math.round((income.revenue.total - income.cogs.total - income.operating.total - income.admin.total) * 100) / 100);
  });

  it('مصروف تشغيلي وعمومي، رأس مال، مسحوبات، وتوزيع أرباح بالنسب', async () => {
    const accounts = (await call(admin, '/api/accounts')).data.accounts;
    const safe = accounts.find((account: any) => account.type === 'SAFE');
    const before = (await get('income')).data;

    const a = await call(admin, '/api/accounting/partners', { name: 'شريك أول', sharePercent: 60 });
    const b = await call(admin, '/api/accounting/partners', { name: 'شريك تاني', sharePercent: 30 });
    assert.equal(a.status, 201);
    const capital = await call(admin, `/api/accounting/partners/${a.data.id}/capital`, { amount: 50000, into: `TREASURY:${safe.id}` });
    assert.equal(capital.status, 201);
    assert.equal((await call(admin, '/api/accounts')).data.accounts.find((account: any) => account.id === safe.id).balance, safe.balance + 50000, 'رأس المال دخل الخزنة');

    await call(admin, '/api/expenses', { category: 'إيجار', amount: 3000, accountId: safe.id });
    await call(admin, '/api/expenses', { category: 'رسوم بنكية', amount: 200, accountId: safe.id });
    const after = (await get('income')).data;
    assert.equal(after.operating.total, before.operating.total + 3000);
    assert.equal(after.admin.total, before.admin.total + 200);
    assert.equal(after.net, Math.round((before.net - 3200) * 100) / 100);

    let state = (await get('partners')).data;
    assert.equal(state.undistributed, after.net);
    const refused = await call(admin, '/api/accounting/distributions', { amount: 1000 });
    assert.equal(refused.status, 400, 'النسب لازم تكمّل 100');
    await call(admin, `/api/accounting/partners/${b.data.id}`, { sharePercent: 40 }, 'PATCH');
    if (state.undistributed > 1000) {
      assert.equal((await call(admin, '/api/accounting/distributions', { amount: state.undistributed + 1 })).status, 400, 'أكتر من المتاح');
      const done = await call(admin, '/api/accounting/distributions', { amount: 1000 });
      assert.equal(done.status, 201);
      assert.deepEqual(done.data.parts.map((part: any) => part.amount), [600, 400]);
      const out = await call(admin, `/api/accounting/partners/${a.data.id}/withdraw`, { amount: 250, accountId: safe.id });
      assert.equal(out.status, 201);
      state = (await get('partners')).data;
      const first = state.partners.find((partner: any) => partner.id === a.data.id);
      assert.equal(first.capital, 50000);
      assert.equal(first.current, 350);
      assert.equal(state.distributed, 1000);
    }

    const manual = await call(admin, '/api/accounting/entries', { memo: 'شراء تجهيزات', lines: [{ key: 'FIXED_ASSETS', debit: 4000 }, { key: `TREASURY:${safe.id}`, credit: 4000 }] });
    assert.equal(manual.status, 201);
    assert.equal((await call(admin, '/api/accounting/entries', { memo: 'غلط', lines: [{ key: 'FIXED_ASSETS', debit: 10 }, { key: 'LOANS', credit: 9 }] })).status, 400, 'قيد مش متزن');
    assert.equal((await call(admin, '/api/accounting/entries', { memo: 'غلط', lines: [{ key: 'CUSTOMERS', debit: 10 }, { key: 'LOANS', credit: 10 }] })).status, 400, 'حساب بيتحرك من شاشته');
    assert.equal((await call(cashier, '/api/accounting/journal')).status, 403);

    const sheet = (await get('balance-sheet')).data;
    assert.ok(Math.abs(sheet.totals.assets - sheet.totals.liabilities - sheet.totals.equity) < 0.01);
    assert.equal((await call(admin, `/api/accounting/entries/${manual.data.id}`, undefined, 'DELETE')).status, 204);
    const safeNow = (await call(admin, '/api/accounts')).data.accounts.find((account: any) => account.id === safe.id).balance;
    const chart = (await get('chart')).data;
    assert.equal(chart.find((row: any) => row.key === `TREASURY:${safe.id}`).balance, safeNow, 'حذف القيد رجّع الخزنة');
  });
});

describe('الموظفين والبصمة', () => {
  it('موظف برقم بصمة، تسجيلات من الجهاز والملف واليدوي، وملخص الشهر', async () => {
    const made = await call(admin, '/api/employees', { name: 'محمود البائع', jobTitle: 'بائع', deviceCode: '7', salary: 6000, workStart: '10:00', workEnd: '22:00', dayOff: 5 });
    assert.equal(made.status, 201);
    assert.equal((await call(admin, '/api/employees', { name: 'تاني', deviceCode: '7' })).status, 409, 'رقم البصمة مبيتكررش');
    assert.equal((await call(cashier, '/api/employees')).status, 403);

    // A device that was not registered is refused; once its serial is saved, its records come in.
    const push = (serial: string, body: string) => fetch(`${base}/iclock/cdata?SN=${serial}&table=ATTLOG`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body });
    const monday = new Date();
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) - 7); // Monday of last week
    const iso = (offset: number) => {
      const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    const log = `7\t${iso(0)} 09:55:10\t0\t1\t0\t0\n7\t${iso(0)} 22:05:00\t1\t1\t0\t0\n99\t${iso(0)} 10:00:00\t0\t1\t0\t0\n`;
    assert.equal((await push('ZK123', log)).status, 403);
    await call(admin, '/api/attendance/settings', { deviceSerials: ['ZK123'], graceMinutes: 10 }, 'PUT');
    const accepted = await push('ZK123', log);
    assert.equal(accepted.status, 200);
    assert.match(await accepted.text(), /^OK/);
    assert.match(await (await fetch(`${base}/iclock/cdata?SN=ZK123&options=all`)).text(), /GET OPTION FROM: ZK123/);

    // The same file again adds nothing; a late day comes from the exported file; a missed time is added by hand.
    const file = await call(admin, '/api/attendance/import', { text: `${log}7 ${iso(1)} 10:40:00 0 1\n` });
    assert.equal(file.data.saved, 1);
    assert.equal(file.data.repeated, 2);
    assert.deepEqual(file.data.unknown, ['99']);
    assert.equal((await call(admin, '/api/attendance/punch', { employeeId: made.data.id, date: iso(1), time: '21:10' })).status, 201);

    const days = (await call(admin, `/api/attendance?from=${iso(0)}&to=${iso(2)}&employeeId=${made.data.id}`)).data.rows;
    const at = (date: string) => days.find((row: any) => row.date === date);
    assert.equal(at(iso(0)).status, 'PRESENT');
    assert.equal(at(iso(0)).hours, 12.2);
    assert.equal(at(iso(1)).status, 'LATE');
    assert.equal(at(iso(1)).lateMinutes, 30);
    assert.equal(at(iso(2)).status, 'ABSENT');

    const summary = (await call(admin, `/api/attendance/summary?month=${iso(0).slice(0, 7)}`)).data.find((row: any) => row.id === made.data.id);
    assert.ok(summary.present >= 1 && summary.salary === 6000);
    assert.equal(summary.net, Math.round((6000 - (6000 / 30) * summary.absent) * 100) / 100);
  });
});

describe('حسابات الموردين', () => {
  it('أجل السداد، أعمار الفواتير، سند بطريقة دفع، وخصم مكتسب', async () => {
    const supplier = (await call(admin, '/api/suppliers', { name: 'مصنع الأعمار', termDays: 15, creditLimit: 20000, contact: 'أستاذ سامي', category: 'قمصان', openingBalance: 1000 })).data;
    const model = (await call(admin, '/api/products')).data[0];
    const bought = await call(admin, '/api/purchases', { supplierId: supplier.id, items: [{ variantId: model.variants[0].id, quantity: 10, unitCost: 200 }] });
    assert.equal(bought.status, 201);
    // Make the invoice 40 days old: with 15 days allowed it is 25 days overdue.
    await prisma.purchase.update({ where: { id: bought.data.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });

    let account = (await call(admin, `/api/suppliers/${supplier.id}/account`)).data;
    assert.equal(account.balance, 3000);
    assert.equal(account.aging.d30, 2000);
    assert.equal(account.invoices.find((invoice: any) => invoice.id === bought.data.id).overdueDays, 25);

    // A payment settles the opening balance first, then the oldest invoice.
    const paid = await call(admin, `/api/suppliers/${supplier.id}/payments`, { amount: 1500, method: 'TRANSFER', reference: 'TR-77' });
    assert.equal(paid.status, 201);
    assert.ok(paid.data.seq > 0);
    const discount = await call(admin, `/api/suppliers/${supplier.id}/payments`, { amount: 100, method: 'DISCOUNT', note: 'خصم تعجيل' });
    assert.equal(discount.status, 201);
    account = (await call(admin, `/api/suppliers/${supplier.id}/account`)).data;
    assert.equal(account.balance, 1400);
    assert.equal(account.invoices.find((invoice: any) => invoice.id === bought.data.id).remaining, 1400);
    assert.equal(account.payments[0].method === 'DISCOUNT' || account.payments[1].method === 'DISCOUNT', true);

    const listed = (await call(admin, '/api/suppliers')).data.find((row: any) => row.id === supplier.id);
    assert.equal(listed.balance, 1400);
    assert.equal(listed.overdue, 1400);
    assert.equal(listed.termDays, 15);
    const statement = (await call(admin, `/api/suppliers/${supplier.id}/statement`)).data;
    assert.equal(statement.closing, 1400, 'كشف الحساب بنفس الرصيد');

    // The discount is income in the books, and the books still balance.
    const chart = (await call(admin, '/api/accounting/chart')).data;
    assert.ok(chart.find((row: any) => row.key === 'PURCHASE_DISCOUNT').balance >= 100);
    const sheet = (await call(admin, '/api/accounting/balance-sheet')).data;
    assert.ok(Math.abs(sheet.totals.assets - sheet.totals.liabilities - sheet.totals.equity) < 0.01);
  });
});

describe('برنامج النقاط', () => {
  it('سجل الحركات والمستويات وحد الاستبدال والتعديل اليدوي', async () => {
    const [admin, cashier] = [await login('admin@test.local'), await login('cashier@test.local')];
    const model = await makeModel('LOY-1', 1000, 20);
    const item = [{ variantId: model.M.id, quantity: 1 }];
    const who = { customerName: 'عميل مستويات', customerPhone: '01077778888' };
    const rules = {
      enabled: true,
      spendPerPoint: 10,
      pointValue: 1,
      minRedeem: 20,
      maxRedeemPercent: 10,
      welcomePoints: 15,
      tiers: [
        { name: 'أساسي', minPoints: 0, multiplier: 1 },
        { name: 'مميز', minPoints: 100, multiplier: 2 },
      ],
    };
    assert.equal((await call(admin, '/api/settings/loyalty', rules, 'PUT')).status, 200);

    // First invoice: 1000 / 10 = 100 points at the first level, plus the welcome points once.
    const first = await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', ...who });
    assert.equal(first.status, 201);
    assert.equal(first.data.pointsEarned, 100);
    let looked = (await call(cashier, `/api/customers/lookup?phone=${who.customerPhone}`)).data;
    assert.equal(looked.points, 115);
    assert.equal(looked.tier, 'مميز');

    // Points pay for 10% of the invoice at most.
    assert.equal((await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', redeemPoints: 115, ...who })).status, 400, 'فوق حد الاستبدال');
    // Second invoice at the higher level: (1000 − 100) / 10 × 2 = 180, and no second welcome.
    const second = await call(admin, '/api/sales', { items: item, paymentMethod: 'CASH', redeemPoints: 100, ...who });
    assert.equal(second.status, 201);
    assert.equal(Number(second.data.total), 900);
    assert.equal(second.data.pointsEarned, 180);
    looked = (await call(cashier, `/api/customers/lookup?phone=${who.customerPhone}`)).data;
    assert.equal(looked.points, 115 - 100 + 180);

    // By hand: the cashier may not, a manager may, and never below zero.
    assert.equal((await call(cashier, `/api/loyalty/customers/${looked.id}/adjust`, { points: 50, note: 'هدية' })).status, 403);
    assert.equal((await call(admin, `/api/loyalty/customers/${looked.id}/adjust`, { points: -1000, note: 'تصحيح' })).status, 400);
    assert.equal((await call(admin, `/api/loyalty/customers/${looked.id}/adjust`, { points: -95, note: 'تصحيح' })).data.points, 100);

    const member = (await call(cashier, `/api/loyalty/customers/${looked.id}`)).data;
    assert.equal(member.points, 100);
    assert.deepEqual(
      member.entries.map((entry: { kind: string; points: number }) => [entry.kind, entry.points]).reverse(),
      [['EARN', 100], ['BONUS', 15], ['REDEEM', -100], ['EARN', 180], ['ADJUST', -95]],
    );
    assert.equal(member.entries[0].balance, 100);

    const overview = (await call(cashier, '/api/loyalty/overview')).data;
    assert.ok(overview.members >= 1);
    assert.equal(overview.liability, overview.outstanding * 1);
    assert.equal(overview.tiers.find((tier: { name: string }) => tier.name === 'مميز').members >= 1, true);

    await call(admin, '/api/settings/loyalty', { ...rules, enabled: false, maxRedeemPercent: 100, welcomePoints: 0, tiers: [{ name: 'برونزي', minPoints: 0, multiplier: 1 }] }, 'PUT');
  });
});

describe('مرتجعات الموقع وتنبيه السحب', () => {
  it('طلب مرتجع من الموقع: بيظهر في التنبيهات، بيتستلم أو بيترفض، وبيدخل التقرير بسببه', async () => {
    const [admin, cashier] = [await login('admin@test.local'), await login('cashier@test.local')];
    const model = await makeModel('WR-1', 400, 10);
    const headers = { 'x-api-key': (await call(admin, '/api/api-keys', { name: 'returns-site' })).data.key };
    const placed = await call(null, '/api/public/v1/orders', { reference: 'WEB-RET-1', customerName: 'عميل الموقع', phone: '01033334444', address: 'عنوان', prepaid: true, items: [{ sku: model.M.sku, quantity: 2 }, { sku: model.L.sku, quantity: 1 }] }, 'POST', headers);
    const id = placed.data.id;
    const request = { reference: 'RET-1', reason: 'المقاس غير مناسب', items: [{ sku: model.M.sku, quantity: 1 }] };
    assert.equal((await call(null, '/api/public/v1/orders/WEB-RET-1/returns', request, 'POST', headers)).status, 409, 'الطلب لسه ماتشحنش');

    const carrier = await prisma.carrier.findFirstOrThrow({ where: { active: true } });
    assert.equal((await call(cashier, `/api/orders/${id}/ship`, { carrierId: carrier.id, trackingNumber: 'WR1' })).status, 200);
    await call(cashier, `/api/orders/${id}/deliver`, {});
    assert.equal((await call(null, '/api/public/v1/orders/WEB-RET-1/returns', request, 'POST')).status, 401);
    assert.equal((await call(null, '/api/public/v1/orders/WEB-RET-1/returns', { ...request, items: [{ sku: model.M.sku, quantity: 5 }] }, 'POST', headers)).status, 400);
    const asked = await call(null, '/api/public/v1/orders/WEB-RET-1/returns', request, 'POST', headers);
    assert.equal(asked.status, 201);
    assert.equal((await call(null, '/api/public/v1/orders/WEB-RET-1/returns', request, 'POST', headers)).data.id, asked.data.id, 'نفس المرجع مايتكررش');

    const alerts = (await call(cashier, '/api/alerts')).data;
    assert.equal(alerts.webReturns.some((entry: { id: string }) => entry.id === asked.data.id), true);
    assert.equal(await stockOf(model.M.id), 8, 'الطلب لسه ماترجعش للمخزون');

    const refundPath = `/api/online-returns/${asked.data.id}/refund`;
    assert.equal((await call(admin, refundPath, { amount: 400, payment: paymentFor() })).status, 409);
    const received = await call(cashier, `/api/orders/${id}/return`, { items: [{ itemId: placed.data.id && (await prisma.onlineOrderItem.findFirstOrThrow({ where: { orderId: id, sku: model.M.sku } })).id, quantity: 1 }], requestId: asked.data.id, refundAmount: 0 });
    assert.equal(received.status, 200);
    assert.equal((await call(cashier, refundPath, { amount: 400 })).status, 403);
    assert.equal((await call(admin, refundPath, { amount: 401 })).status, 409);
    const attempts = await Promise.all([call(admin, refundPath, { amount: 400, payment: paymentFor() }), call(admin, refundPath, { amount: 400, payment: paymentFor() })]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    assert.equal(await prisma.orderRefund.count({ where: { orderId: id, amount: 400, shippingCost: 0 } }), 1);
    assert.equal(await stockOf(model.M.id), 9);

    const second = await call(null, '/api/public/v1/orders/WEB-RET-1/returns', { reference: 'RET-2', reason: 'عيب في القطعة', items: [{ sku: model.L.sku, quantity: 1 }] }, 'POST', headers);
    assert.equal((await call(cashier, `/api/online-returns/${second.data.id}/reject`, { note: 'القطعة مستخدمة' })).status, 200);
    assert.equal((await call(cashier, `/api/online-returns/${second.data.id}/reject`, { note: 'تاني' })).status, 409);

    const report = (await call(cashier, '/api/online-returns')).data;
    const mine = report.list.filter((entry: { order: { id: string } }) => entry.order.id === id);
    assert.deepEqual(mine.map((entry: { status: string }) => entry.status).sort(), ['RECEIVED', 'REJECTED']);
    assert.equal(mine.find((entry: { status: string }) => entry.status === 'RECEIVED').refund, 400);
    assert.equal(report.reasons.some((entry: { reason: string; pieces: number }) => entry.reason === 'المقاس غير مناسب' && entry.pieces >= 1), true);
    assert.equal((await call(cashier, '/api/alerts')).data.webReturns.length, alerts.webReturns.length - 1);
  });

  it('موديل سحبه عالي ومخزونه مايكفيش أسبوع بيطلع في تنبيه إعادة الطلب', async () => {
    const admin = await login('admin@test.local');
    const model = await makeModel('HOT-1', 200, 6);
    assert.equal((await call(admin, '/api/sales', { items: [{ variantId: model.M.id, quantity: 5 }, { variantId: model.L.id, quantity: 5 }], paymentMethod: 'CASH' })).status, 201);
    const alerts = (await call(admin, '/api/alerts')).data;
    const hot = alerts.reorder.find((entry: { modelCode: string }) => entry.modelCode === 'HOT-1');
    assert.ok(hot, 'باع 10 في أسبوعين وفاضل قطعتين');
    assert.equal(hot.sold, 10);
    assert.ok(hot.daysLeft <= 7);
    assert.equal(alerts.thresholds.staleDays >= 7, true);
  });
});


describe('حركة الصنف وأداء الموظفين', () => {
  it('كارت الصنف: رصيد أول، وارد ومنصرف، رصيد بعد كل حركة، ورقم المستند', async () => {
    if (!(await call(cashier, '/api/shifts/current')).data) await call(cashier, '/api/shifts/open', { openingCash: 0 });
    const model = await makeModel('MOVE-1', 200, 5);
    const sale = await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 2 }], paymentMethod: 'CASH' });
    assert.equal(sale.status, 201);
    await call(cashier, `/api/sales/${sale.data.id}/return`, { items: [{ itemId: sale.data.items[0].id, quantity: 1 }], reason: 'المقاس غير مناسب', method: 'CASH' });
    const today = new Date().toLocaleDateString('en-CA');
    const range = `from=${today}&to=${today}`;

    const card = (await call(admin, `/api/reports/movements/${model.id}?${range}`)).data;
    assert.deepEqual([card.opening, card.in, card.out, card.closing, card.product.current], [0, 11, 2, 9, 9]);
    assert.deepEqual([card.sold, card.returned], [2, 1]);
    assert.equal(card.lines[0].reason, 'SALE_RETURN');
    assert.equal(card.lines[0].balance, 9, 'الرصيد بعد آخر حركة');
    const sold = card.lines.find((line: any) => line.reason === 'SALE');
    assert.deepEqual([sold.delta, sold.balance, sold.ref, sold.size], [-2, 8, `F-${String(sale.data.seq).padStart(5, '0')}`, 'M']);
    assert.ok(sold.user, 'اسم من سجّل الحركة');
    assert.deepEqual(card.variants.find((row: any) => row.size === 'M').closing, 4);
    assert.equal(card.days.at(-1).out, 2);

    const list = (await call(admin, `/api/reports/movements?${range}`)).data;
    const row = list.models.find((entry: any) => entry.id === model.id);
    assert.deepEqual([row.opening, row.in, row.out, row.closing], [0, 11, 2, 9]);
    assert.ok(list.reasons.some((entry: any) => entry.reason === 'SALE'));
    // Before the model existed it had nothing; from tomorrow its opening balance is today's closing.
    const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA');
    assert.equal((await call(admin, `/api/reports/movements/${model.id}?from=${tomorrow}&to=${tomorrow}`)).data.opening, 9);
    assert.equal((await call(cashier, `/api/reports/movements?${range}`)).status, 403);
  });

  it('فاتورة من انقطاع الاتصال: بتتسجل بوقت البيع، مبتتكررش، ومبترفضش لو المخزون خلص', async () => {
    if (!(await call(cashier, '/api/shifts/current')).data) await call(cashier, '/api/shifts/open', { openingCash: 0 });
    const model = await makeModel('OFF-1', 300, 1);
    const soldAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const body = { items: [{ variantId: model.M.id, quantity: 1 }], paymentMethod: 'CASH', clientRef: crypto.randomUUID(), soldAt };
    const first = await call(cashier, '/api/sales', body);
    assert.equal(first.status, 201);
    assert.equal(new Date(first.data.createdAt).toISOString(), soldAt);
    const again = await call(cashier, '/api/sales', body);
    assert.equal(again.data.id, first.data.id, 'نفس الفاتورة لو اتبعتت مرتين');
    assert.equal(await stockOf(model.M.id), 0);

    // The same last piece was also sold on the device before it heard: the sale stands and the count shows the gap.
    const second = await call(cashier, '/api/sales', { ...body, clientRef: crypto.randomUUID() });
    assert.equal(second.status, 201);
    assert.equal(await stockOf(model.M.id), -1);
    // At the till with a connection the same sale is refused.
    assert.equal((await call(cashier, '/api/sales', { items: [{ variantId: model.M.id, quantity: 1 }], paymentMethod: 'CASH' })).status, 409);
    // A device clock set ahead is not believed.
    const ahead = await call(cashier, '/api/sales', { items: [{ variantId: model.L.id, quantity: 1 }], paymentMethod: 'CASH', clientRef: crypto.randomUUID(), soldAt: new Date(Date.now() + 86_400_000).toISOString() });
    assert.ok(Math.abs(new Date(ahead.data.createdAt).getTime() - Date.now()) < 60_000);
  });

  it('أداء الموظف: مبيعاته وأكثر صنف باعه ووردياته وعملياته', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    const range = `from=${today}&to=${today}`;
    const all = (await call(admin, `/api/reports/staff?${range}`)).data;
    const me = all.staff.find((row: any) => row.name === 'كاشير') ?? all.staff.find((row: any) => row.role === 'CASHIER');
    assert.ok(me && me.invoices > 0 && me.total > 0 && me.pieces > 0 && me.top?.name);
    assert.equal(Math.round(all.staff.reduce((sum: number, row: any) => sum + row.total, 0)), Math.round(all.totals.total));
    assert.equal(me.days.length, 1);

    const detail = (await call(admin, `/api/reports/staff/${me.id}?${range}`)).data;
    assert.deepEqual([detail.summary.invoices, detail.summary.total], [me.invoices, me.total]);
    assert.ok(detail.top.length > 0 && detail.top[0].pieces >= detail.top.at(-1).pieces);
    assert.equal(Math.round(detail.hours.reduce((a: number, b: number) => a + b, 0)), Math.round(me.total));
    assert.ok(detail.shifts.length > 0 && detail.shifts.some((shift: any) => shift.invoices > 0));
    assert.ok(detail.returns.length > 0 && detail.actions.some((entry: any) => entry.action === 'sale.return'));
    assert.ok(detail.sales[0].items.length > 0);
    const todayLog = detail.daily.find((row: any) => row.date === today);
    assert.ok(todayLog.arrived && todayLog.source === 'SHIFT' && todayLog.pieces === detail.summary.pieces);
    assert.equal(todayLog.returnedPieces, detail.summary.refunds.pieces);
    assert.ok(todayLog.returnedPieces > 0);
    // Nothing a cashier can call removes an invoice, a return, a stock movement or a line of the log.
    for (const [method, path] of [['DELETE', `/api/sales/${detail.sales[0].id}`], ['DELETE', '/api/audit'], ['DELETE', `/api/reports/staff/${me.id}`], ['DELETE', `/api/shifts/${detail.shifts[0].id}`]] as const) {
      const tried = await call(cashier, path, undefined, method);
      assert.ok([403, 404].includes(tried.status), `${method} ${path}`);
    }
    assert.equal((await call(admin, `/api/reports/staff/${me.id}?${range}`)).data.summary.invoices, detail.summary.invoices);
    assert.equal((await call(cashier, `/api/reports/staff?${range}`)).status, 403);
  });
});

describe('برنامج الطباعة', () => {
  const key = 'ab'.repeat(16);
  const poll = () => call(null, '/api/print-agent/poll', { key, computer: 'TILL-1', printers: ['XP-80C', 'Xprinter XP-365B'] });

  it('الشاشة تعرض طابعات ويندوز التي أبلغ بها البرنامج، وتطبع عليها بالاسم', async () => {
    assert.equal((await call(cashier, `/api/print-agent/${key}`)).data.online, false);
    assert.equal((await call(cashier, `/api/print-agent/${key}/print`, { printer: 'XP-80C', data: 'G0A=' })).status, 409);

    // The helper is waiting when the job is sent, and answers that it printed.
    const waitingPoll = poll();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const state = (await call(cashier, `/api/print-agent/${key}`)).data;
    assert.deepEqual([state.online, state.computer, state.printers], [true, 'TILL-1', ['XP-80C', 'Xprinter XP-365B']]);
    const printing = call(cashier, `/api/print-agent/${key}/print`, { printer: 'XP-80C', data: 'G0A=' });
    const job = (await waitingPoll).data;
    assert.deepEqual([job.printer, job.data], ['XP-80C', 'G0A=']);
    assert.equal((await call(null, '/api/print-agent/done', { key, id: job.id, ok: true })).status, 204);
    assert.equal((await printing).status, 200);

    // A job sent between two of the helper's calls waits for the next one; a printer that refuses is reported.
    const refused = call(cashier, `/api/print-agent/${key}/print`, { printer: 'Missing', data: 'G0A=' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const next = (await poll()).data;
    assert.equal(next.printer, 'Missing');
    await call(null, '/api/print-agent/done', { key, id: next.id, ok: false, error: 'printer not found: Missing' });
    const answer = await refused;
    assert.equal(answer.status, 502);
    assert.match(answer.data.error, /printer not found/);
  });

  it('لا طباعة بلا حساب، والبرنامج يُنزَّل بمفتاح الجهاز', async () => {
    assert.equal((await call(null, `/api/print-agent/${key}`)).status, 401);
    assert.equal((await call(null, `/api/print-agent/${key}/print`, { printer: 'XP-80C', data: 'G0A=' })).status, 401);
    assert.equal((await call(null, '/api/print-agent/poll', { key: 'short', printers: [] })).status, 400);
    const script = await (await fetch(`${base}/api/print-agent/helper.ps1?key=${key}`)).text();
    assert.ok(script.includes(`$Key = '${key}'`) && script.includes(`${base}/api/print-agent`) && !/[^\x00-\x7f]/.test(script));
    const launcher = await fetch(`${base}/api/print-agent/helper.cmd?key=${key}`);
    assert.match(launcher.headers.get('content-disposition') ?? '', /fero-print\.cmd/);
  });
});

describe('شجرة التصنيفات', () => {
  it('الاسم يتكرر تحت آباء مختلفين، والموديل يسكن في أي مستوى، والفرع كله يُبحث مرة واحدة', async () => {
    const leaf = (names: string[]) => prisma.$transaction((tx) => categoryAt(tx, names));
    const cotton = await leaf(['قمصان الشجرة', 'القطن', 'إسلم', 'سادة', 'نص ياقة', 'كم طويل', 'جيبين']);
    const linen = await leaf(['قمصان الشجرة', 'الكتان', 'إسلم', 'سادة', 'نص ياقة', 'كم طويل', 'جيبين']);
    assert.notEqual(cotton, linen);
    assert.equal(await leaf(['قمصان الشجرة', 'القطن', 'إسلم', 'سادة', 'نص ياقة', 'كم طويل', 'جيبين']), cotton);
    assert.equal((await prisma.category.findUnique({ where: { id: cotton! } }))!.path, 'قمصان الشجرة / القطن / إسلم / سادة / نص ياقة / كم طويل / جيبين');

    const deep = await call(admin, '/api/products', { modelCode: 'TR-1', name: 'قميص قطن', price: 500, categoryId: cotton, cells: [{ color: 'أبيض', size: 'M', quantity: 2 }] });
    assert.equal(deep.status, 201);
    const at = async (id: string) => (await call(admin, `/api/products/${id}`)).data.category;
    assert.equal((await at(deep.data.id)).path, 'قمصان الشجرة / القطن / إسلم / سادة / نص ياقة / كم طويل / جيبين');
    await call(admin, '/api/products', { modelCode: 'TR-2', name: 'قميص كتان', price: 600, categoryId: linen, cells: [{ color: 'بيج', size: 'L', quantity: 1 }] });

    const section = await prisma.category.findFirst({ where: { name: 'قمصان الشجرة', parentId: null } });
    const fabric = await prisma.category.findFirst({ where: { name: 'القطن', parentId: section!.id } });
    const codes = async (id: string) => (await call(admin, `/api/products?categoryId=${id}`)).data.map((product: any) => product.modelCode).sort();
    assert.deepEqual(await codes(section!.id), ['TR-1', 'TR-2']);
    assert.deepEqual(await codes(fabric!.id), ['TR-1']);

    // The older pair of names still lands in the right place, and moving a model is one field.
    const old = await call(admin, '/api/products', { modelCode: 'TR-3', name: 'قميص', price: 300, section: 'قمصان الشجرة', category: 'القطن', cells: [{ color: 'أسود', size: 'S', quantity: 1 }] });
    assert.equal((await at(old.data.id)).id, fabric!.id);
    await call(admin, `/api/products/${old.data.id}`, { categoryId: linen }, 'PATCH');
    assert.equal((await at(old.data.id)).id, linen);
  });

  it('إضافة تصنيف وتعديل اسمه وحذفه', async () => {
    const section = (await call(admin, '/api/categories', { name: 'جواكت الشجرة' })).data;
    const child = await call(admin, '/api/categories', { name: 'جلد', parentId: section.id });
    assert.equal(child.data.path, 'جواكت الشجرة / جلد');
    assert.equal((await call(admin, '/api/categories', { name: 'جلد', parentId: section.id })).status, 409);
    assert.equal((await call(cashier, '/api/categories', { name: 'ممنوع' })).status, 403);

    assert.equal((await call(admin, `/api/categories/${section.id}`, { name: 'جواكت' + ' شتوي الشجرة' }, 'PATCH')).data.path, 'جواكت شتوي الشجرة');
    assert.equal((await prisma.category.findUnique({ where: { id: child.data.id } }))!.path, 'جواكت شتوي الشجرة / جلد');

    assert.equal((await call(admin, `/api/categories/${section.id}`, undefined, 'DELETE')).status, 409);
    const model = await call(admin, '/api/products', { modelCode: 'TR-9', name: 'جاكيت', price: 900, categoryId: child.data.id, cells: [{ color: 'أسود', size: 'L', quantity: 1 }] });
    assert.equal((await call(admin, `/api/categories/${child.data.id}`, undefined, 'DELETE')).status, 409);
    await call(admin, `/api/products/${model.data.id}`, { categoryId: section.id }, 'PATCH');
    assert.equal((await call(admin, `/api/categories/${child.data.id}`, undefined, 'DELETE')).status, 204);
    const listed = (await call(admin, '/api/categories')).data;
    assert.ok(listed.some((row: any) => row.id === section.id && row.parentId === null) && !listed.some((row: any) => row.id === child.data.id));
  });
});

describe('حساب الموقع والخصومات الموحدة', () => {
  let headers: Record<string,string>;
  const subject = crypto.randomBytes(32).toString('hex');
  const post = (path:string,body:unknown) => call(null, '/api/public/v1/store/'+path, body, 'POST', headers);
  let item: Awaited<ReturnType<typeof makeModel>>;
  let customerId = '';
  let carrierId = '';
  const balance = async () => (await post('loyalty',{subject})).data.points;
  const cart = (coupon='',points=0) => ({subject,coupon,points,items:[{sku:item.M.sku,price:500,quantity:1}]});
  const place = async (wooOrderId:number,coupon='',points=0) => {
    const quote = await post('quote',cart(coupon,points));
    assert.equal(quote.status,200,JSON.stringify(quote.data));
    return {...cart(coupon,points),stamp:quote.data.stamp,wooOrderId,phone:'01056781234',customerName:'عميل التجربة',address:'عنوان الاختبار',city:'قاهرة اختبار',shippingFee:55};
  };
  const find = async (id:number)=>prisma.onlineOrder.findUniqueOrThrow({where:{externalId:'woo:'+id},include:{items:true}});
  const track = (wooOrderId:number, data={})=>post('order',{wooOrderId,reference:crypto.randomUUID(),...data});
  before(async()=>{
    item=await makeModel('SITE-FOUR',500,12);
    headers={'x-api-key':(await call(admin,'/api/api-keys',{name:'store-checkout'})).data.key};
    customerId=(await prisma.customer.create({data:{name:'عميل الموقع',phone:'01056781234',points:100,lifetimePoints:100}})).id;
    carrierId=(await prisma.carrier.create({data:{code:'site-cod',name:'شركة اختبار'}})).id;
    await prisma.shippingRate.create({data:{governorate:'قاهرة اختبار',fee:55}});
    await call(admin,'/api/settings/loyalty',{enabled:true,pointValue:1,spendPerPoint:100,minRedeem:20,maxRedeemPercent:50,welcomePoints:0,tiers:[{name:'برونزي',minPoints:0,multiplier:1}]},'PUT');
  });
  it('كود ربط من المدير لمرة واحدة والرصيد مش متاح بمجرد رقم الموبايل',async()=>{
    const url='/api/customers/'+customerId+'/store-code';
    assert.equal((await call(cashier,url,{})).status,403);
    const {code}=(await call(admin,url,{})).data;
    assert.equal((await post('loyalty',{subject})).data.linked,false);
    assert.equal((await post('quote',cart('',20))).status,409);
    assert.equal((await post('loyalty',{subject,code})).data.points,100);
    assert.equal((await post('loyalty',{subject:'a'.repeat(64),code})).status,409);
    assert.equal((await call(admin,url,{})).status,409);
  });
  it('الكوبون والرصيد يتخصموا مرة ويرجعوا مرة بعد إلغاء التجهيز',async()=>{
    const coupon=(await call(admin,'/api/coupons',{code:'CUSTOMER20',type:'PERCENT',value:20,minTotal:490,maxUses:1})).data;
    const body=await place(99601,'CUSTOMER20',30);
    const results=await Promise.all([post('commit',body),post('commit',body)]);
    assert.deepEqual(results.map(r=>r.data.total),[425,425]);
    assert.equal(await balance(),70);
    assert.equal(await stockOf(item.M.id),11);
    assert.equal((await post('quote',cart('CUSTOMER20'))).status,400);
    const original=await find(99601);
    assert.equal((await call(admin,'/api/orders/'+original.id+'/prepare',{})).status,200);
    for (const r of await Promise.all([track(99601,{cancel:true}),track(99601,{cancel:true})])) assert.equal(r.data.status,'CANCELLED');
    assert.equal(await balance(),100);
    assert.equal(await stockOf(item.M.id),12);
    assert.equal((await prisma.coupon.findUniqueOrThrow({where:{id:coupon.id}})).usedCount,0);
  });
  it('العرض الأفضل يطبق بدون تكديس، كسب النقاط بعد الإقفال مرة واحدة',async()=>{
    await call(admin,'/api/coupons',{code:'AUTO15',webAuto:true,type:'AMOUNT',value:15,minTotal:400});
    assert.equal((await post('quote',cart())).data.discount,15);
    assert.equal((await post('quote',cart('CUSTOMER20'))).data.discount,100);
    const body=await place(99602,'',20);
    assert.equal((await post('commit',body)).data.total,520);
    const order=await find(99602);
    const path='/api/orders/'+order.id;
    await call(admin,path+'/ship',{carrierId});
    assert.equal((await track(99602,{cancel:true})).status,409);
    await call(admin,path+'/deliver',{});
    assert.equal(await balance(),80);
    assert.equal((await call(admin,path+'/close',{})).status,200);
    assert.equal((await call(admin,path+'/close',{})).status,409);
    assert.equal(await balance(),84);
  });
  it('تبديل مقاس وحساب فرق السعر والشحن والمخزون والنقاط بدون تكرار',async()=>{
    const body=await place(99603,'',20);
    await post('commit',body);
    const original=await find(99603);
    const path='/api/orders/'+original.id;
    await call(admin,path+'/ship',{carrierId});
    await call(admin,path+'/deliver',{});
    const request={id:crypto.randomUUID(),reason:'تغيير المقاس',items:[{sku:item.M.sku,quantity:1}],replacementSku:item.L.sku,replacementPrice:500};
    assert.equal((await track(99603,{request:{...request,replacementSku:item.M.sku}})).status,409);
    const response=await track(99603,{request});
    assert.equal(response.status,200,JSON.stringify(response.data));
    assert.equal(response.data.returns[0].replacement.size,'L');
    await track(99603,{request});
    const entry=await prisma.onlineReturn.findFirstOrThrow({where:{orderId:original.id}});
    assert.equal((await call(admin,path+'/close',{})).status,409);
    assert.equal((await call(admin,path+'/return',{items:[{itemId:original.items[0].id,quantity:1}],requestId:entry.id})).status,409);
    const accept=()=>call(admin,'/api/online-returns/'+entry.id+'/exchange',{});
    const attempts=await Promise.all([accept(),accept()]);
    assert.deepEqual(attempts.map(a=>a.status).sort(),[201,409]);
    assert.equal(attempts.find(a=>a.status===201)?.data.total,90);
    assert.equal(await prisma.onlineOrder.count({where:{exchangeOfId:original.id}}),1);
    assert.equal(await balance(),84);
    assert.equal(await stockOf(item.M.id),11);
    assert.equal(await stockOf(item.L.id),11);
    assert.equal(await prisma.syncJob.count({where:{type:'PUSH_EXCHANGE',targetId:entry.id}}),1);
    assert.equal((await call(admin,'/api/online-returns/'+entry.id+'/refund',{amount:465,payment:paymentFor()})).status,409);
  });
  it('رفض عرض منتهي أو سعر متغير وحفظ القروش ونقاط المرتجع الجزئي',async()=>{
    const body=await place(99604,'',21);
    const basket={...body,items:[{sku:item.M.sku,quantity:3,price:500}]};
    assert.equal((await post('commit',basket)).status,409,'تغيير كمية بعد المعاينة');
    const quote=await post('quote',basket);
    const paid=await post('commit',{...basket,stamp:quote.data.stamp});
    assert.equal(paid.data.total,1519);
    const saved=await find(99604);
    const path='/api/orders/'+saved.id;
    await call(admin,path+'/ship',{carrierId});
    await call(admin,path+'/deliver',{});
    const start=await balance();
    const partial=await call(admin,path+'/return',{items:[{itemId:saved.items[0].id,quantity:1}],payment:paymentFor('CARRIER')});
    assert.equal(partial.status,200);
    assert.equal(Number(partial.data.refunds[0].amount),488);
    assert.equal(await balance(),start+7);
    await prisma.onlineOrder.update({where:{id:saved.id},data:{returnDeadline:new Date(0)}});
    await closeExpiredOrders();
    await closeExpiredOrders();
    assert.equal(await balance(),start+7+9);
    await prisma.coupon.create({data:{code:'RND-TEST',type:'AMOUNT',value:20,expiresAt:new Date(0)}});
    assert.equal((await post('quote',cart('RND-TEST'))).status,400);
    await prisma.coupon.update({where:{code:'RND-TEST'},data:{expiresAt:null}});
    const priced=await post('quote',{...basket,coupon:'RND-TEST'});
    assert.equal(priced.data.items[0].extraCents,1);
    assert.equal(priced.data.items[0].total,1459);
  });

});

describe('صور ألوان الموديلات', () => {
  it('يقبل صور الموديل فقط ويحافظ على الربط عند تغيير الغلاف ويحذف الربط عند حذف الصورة', async () => {
    const images = ['https://example.test/a.jpg', 'https://example.test/b.jpg'];
    const body = { name: 'قميص', modelCode: 'PHOTOS-01', price: 500, images, cells: [{color:'أحمر',size:'M',quantity:0}] };
    for (const colorImages of [{ أزرق: images[0] }, { أحمر: 'https://example.test/other.jpg' }]) {
      assert.equal((await call(admin, '/api/products', { ...body, colorImages })).status, 400);
    }
    const created = await call(admin, '/api/products', { ...body, colorImages: { أحمر: images[1] } });
    assert.equal(created.status, 201);
    const url = '/api/products/' + created.data.id;
    const changed = await call(admin, url, { images: [...images].reverse() }, 'PATCH');
    assert.deepEqual(changed.data.colorImages, { أحمر: images[1] });
    assert.deepEqual((await call(admin,url,{images:[images[0]]},'PATCH')).data.colorImages,{});
    assert.deepEqual((await call(admin,url,{colorImages:{أحمر:images[0]}},'PATCH')).data.colorImages,{أحمر:images[0]});
  });

  it('يضيف نموذجي العرض مرة واحدة ويربط كل المقاسات بصور ووكومرس حتى بعد تغيير الروابط', async () => {
    const { addSamples } = await import('../prisma/color-samples.js');
    const { pushProduct } = await import('../src/services/woo.js');
    for (const modelCode of ['VR-1007','VR-1009']) {
      await prisma.product.upsert({where:{modelCode},create:{modelCode,name:modelCode,price:350,images:[]},update:{}});
    }
    const codes = await addSamples('https://example.test');
    assert.equal(codes.length,2);
    assert.deepEqual(await addSamples('https://example.test'),[]);
    const original = global.fetch;
    await setSetting('woo',{enabled:false,url:'https://example.test',consumerKey:'test',consumerSecret:'test',webhookSecret:''});
    try {
      let id = 9000000;
      for (const modelCode of codes) {
        const product = await prisma.product.findUniqueOrThrow({where:{modelCode}});
        let images = product.images.map((_,i)=>({src:'https://example.test/wp/'+i+'.jpg',id:101+i}));
        let batches = 0;
        global.fetch = async (input,init) => {
          const payload = JSON.parse(String(init?.body));
          if (String(input).endsWith('variations/batch')) {
            const rows = [...payload.create,...payload.update];
            assert.equal(rows.length,6);
            for(const row of rows){
              assert.equal(row.stock_quantity,0);
              assert.equal(row.meta_data[0].value,row.attributes[0].option==='أزرق'?'101':'102');
            }
            batches++;
            return Response.json({create:payload.create.map((v:any)=>({sku:v.sku,id:++id})),update:[]});
          }
          return Response.json({id:9000000+codes.indexOf(modelCode),images});
        };
        await pushProduct(product.id);
        const synced = await prisma.product.findUniqueOrThrow({where:{modelCode}});
        assert.deepEqual(synced.colorImages,{أزرق:images[0].src,أحمر:images[1].src});
        images.reverse();
        await pushProduct(product.id);
        assert.equal(batches,2);
      }
    } finally {
      global.fetch = original;
      await setSetting('woo',{enabled:false,url:'',consumerKey:'',consumerSecret:'',webhookSecret:''});
    }
  });
});
