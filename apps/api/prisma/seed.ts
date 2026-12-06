import bcrypt from 'bcryptjs';
import { prisma } from '../src/db.js';
import { createVariant, moveStock } from '../src/lib/stock.js';
import { setSetting } from '../src/lib/settings.js';
import { createOnlineOrder, markDelivered, returnOrderItems } from '../src/services/orders.js';
import { attachDemoImages } from './demo-images.js';

// Demo accounts for local development only. Change them before going live.
const DEMO_USERS = [
  { name: 'شريف', email: 'admin@vero.test', password: 'vero-admin-2026', role: 'ADMIN' as const },
  { name: 'منة', email: 'cashier@vero.test', password: 'vero-cashier-2026', role: 'CASHIER' as const },
  // Stocktake account: counts and edits stock, never sees cost prices.
  { name: 'مسؤول الجرد', email: 'stock@vero.test', password: 'Gard-b878a1', role: 'STOCK' as const },
];

const COLORS: Record<string, string> = {
  أسود: '#1c1c1e',
  أبيض: '#f4f4f0',
  كحلي: '#1f2f56',
  بيج: '#d8c7a8',
  زيتي: '#59603f',
  رمادي: '#8a8d91',
  نبيتي: '#6e1f2f',
  'أزرق جينز': '#4a6c9b',
  موف: '#8f7aa8',
  كاميل: '#b8854f',
};

const MODELS = [
  { code: 'VR-1001', name: 'قميص كتان أوفر سايز', category: 'قمصان', price: 650, cost: 380, colors: ['أبيض', 'بيج', 'زيتي'], sizes: ['S', 'M', 'L', 'XL'] },
  { code: 'VR-1002', name: 'بنطلون جينز واسع', category: 'بناطيل', price: 780, cost: 460, colors: ['أزرق جينز', 'أسود'], sizes: ['28', '30', '32', '34', '36'] },
  { code: 'VR-1003', name: 'تيشيرت قطن بيزك', category: 'تيشيرتات', price: 320, cost: 170, colors: ['أسود', 'أبيض', 'كحلي', 'رمادي', 'نبيتي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1004', name: 'بليزر كلاسيك', category: 'جواكت', price: 1450, cost: 900, colors: ['أسود', 'كاميل'], sizes: ['M', 'L', 'XL'] },
  { code: 'VR-1005', name: 'فستان ميدي ساتان', category: 'فساتين', price: 1100, cost: 640, colors: ['نبيتي', 'زيتي', 'أسود'], sizes: ['S', 'M', 'L'] },
  { code: 'VR-1006', name: 'هودي فليس', category: 'هوديز', price: 720, cost: 410, colors: ['رمادي', 'موف', 'أسود', 'بيج'], sizes: ['M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1007', name: 'جيبة بليسيه طويلة', category: 'جيبات', price: 560, cost: 300, colors: ['بيج', 'أسود', 'كحلي'], sizes: ['S', 'M', 'L'] },
  { code: 'VR-1008', name: 'كارديجان تريكو', category: 'تريكو', price: 690, cost: 390, colors: ['كاميل', 'أبيض', 'موف'], sizes: ['S', 'M', 'L', 'XL'] },
  { code: 'VR-1009', name: 'بنطلون قماش بكسرات', category: 'بناطيل', price: 620, cost: 350, colors: ['أسود', 'بيج', 'رمادي'], sizes: ['30', '32', '34', '36'] },
  { code: 'VR-1010', name: 'قميص بوبلين مخطط', category: 'قمصان', price: 590, cost: 330, colors: ['أبيض', 'كحلي'], sizes: ['S', 'M', 'L', 'XL'] },
];

// Deterministic pseudo-random so every seed produces the same shop.
let state = 7;
const random = (max: number) => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state % max;
};

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

async function main() {
  await prisma.$transaction([
    prisma.syncJob.deleteMany(),
    prisma.stocktake.deleteMany(),
    prisma.shippingRate.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.expense.deleteMany(),
    prisma.purchase.deleteMany(),
    prisma.supplier.deleteMany(),
    prisma.coupon.deleteMany(),
    prisma.carrierSettlement.deleteMany(),
    prisma.shipment.deleteMany(),
    prisma.onlineOrder.deleteMany(),
    prisma.sale.deleteMany(),
    prisma.shift.deleteMany(),
    prisma.product.deleteMany(),
    prisma.category.deleteMany(),
    prisma.carrier.deleteMany(),
    prisma.customer.deleteMany(),
  ]);

  const users = [];
  for (const user of DEMO_USERS) {
    // Upsert, so reseeding does not sign out whoever is using the demo.
    const data = { name: user.name, role: user.role, active: true, passwordHash: await bcrypt.hash(user.password, 10) };
    users.push(await prisma.user.upsert({ where: { email: user.email }, create: { ...data, email: user.email }, update: data }));
  }
  const [admin, cashier] = users;

  await setSetting('store', { name: 'VERO', phone: '', address: '', returnDays: 14, lowStockThreshold: 2, taxNumber: '', vatPercent: 0, monthlyTarget: 100000 });

  const [urgent, jnt] = await Promise.all([
    prisma.carrier.create({ data: { name: 'Urgent', code: 'urgent', adapter: 'URGENT', defaultFee: 65 } }),
    prisma.carrier.create({ data: { name: 'J&T Express', code: 'jnt', adapter: 'JNT', defaultFee: 60 } }),
  ]);

  for (const model of MODELS) {
    await prisma.$transaction(async (tx) => {
      const category = await tx.category.upsert({ where: { name: model.category }, create: { name: model.category }, update: {} });
      const product = await tx.product.create({
        data: { modelCode: model.code, name: model.name, categoryId: category.id, price: model.price, costPrice: model.cost },
      });
      for (const [colorIndex, color] of model.colors.entries()) {
        for (const size of model.sizes) {
          const sku = `${model.code}-${String(colorIndex + 1).padStart(2, '0')}-${size}`;
          const variant = await createVariant(tx, { productId: product.id, sku, color, colorHex: COLORS[color], size });
          await moveStock(tx, { variantId: variant.id, delta: random(9), reason: 'INITIAL', userId: admin.id, skipSync: true });
        }
      }
    });
  }

  await attachDemoImages();

  const inStock = () => prisma.variant.findMany({ where: { quantity: { gte: 2 } }, include: { product: true } });

  // A week of in-store sales.
  const methods = ['CASH', 'CASH', 'CARD', 'INSTAPAY', 'WALLET'] as const;
  for (let day = 6; day >= 0; day--) {
    const salesToday = 2 + random(4);
    for (let n = 0; n < salesToday; n++) {
      const pool = await inStock();
      const picks = [pool[random(pool.length)], pool[random(pool.length)]].slice(0, 1 + random(2));
      const lines = [...new Map(picks.map((variant) => [variant.id, variant])).values()];
      const subtotal = lines.reduce((sum, variant) => sum + Number(variant.product.price), 0);
      await prisma.$transaction(async (tx) => {
        const sale = await tx.sale.create({
          data: {
            cashierId: cashier.id,
            subtotal,
            total: subtotal,
            paid: subtotal,
            paymentMethod: methods[random(methods.length)],
            createdAt: new Date(daysAgo(day).setHours(11 + random(9), random(60))),
            items: {
              create: lines.map((variant) => ({
                variantId: variant.id,
                name: variant.product.name,
                sku: variant.sku,
                color: variant.color,
                size: variant.size,
                unitPrice: variant.product.price,
                unitCost: variant.product.costPrice,
                quantity: 1,
              })),
            },
          },
        });
        for (const variant of lines) {
          await moveStock(tx, { variantId: variant.id, delta: -1, reason: 'SALE', refId: sale.id, userId: cashier.id, skipSync: true });
        }
      });
    }
  }

  // Online orders spread across every stage of their life.
  const customers = [
    ['سارة محمود', '01001234567', '12 شارع عباس العقاد، مدينة نصر', 'القاهرة'],
    ['ندى إبراهيم', '01112345678', '5 شارع سوريا، المهندسين', 'الجيزة'],
    ['يوسف عادل', '01223456789', '40 طريق الحرية', 'الإسكندرية'],
    ['مريم خالد', '01501234567', 'حي الجامعة، شارع الجلاء', 'المنصورة'],
    ['أحمد سمير', '01099887766', 'التجمع الخامس، الحي الثالث', 'القاهرة'],
    ['هبة فتحي', '01155443322', 'شارع البحر', 'طنطا'],
    ['كريم ناصر', '01277665544', 'المعادي، شارع 9', 'القاهرة'],
    ['دينا حسام', '01066554433', 'سموحة، شارع فوزي معاذ', 'الإسكندرية'],
  ];
  // [stage, days since delivery]
  const plan: [string, number][] = [
    ['NEW', 0], ['NEW', 0], ['PREPARING', 0], ['SHIPPED', 0], ['SHIPPED', 0],
    ['DELIVERED', 1], ['DELIVERED', 6], ['DELIVERED', 12], ['PARTIAL', 4], ['RETURNED', 3], ['CLOSED', 20],
  ];

  for (const [index, [stage, deliveredDaysAgo]] of plan.entries()) {
    const [customerName, phone, address, city] = customers[index % customers.length];
    const pool = await inStock();
    const first = pool[random(pool.length)];
    const second = pool[random(pool.length)];
    const items = [{ variantId: first.id, quantity: 1 }];
    if (second.id !== first.id) items.push({ variantId: second.id, quantity: 1 });

    const order = await prisma.$transaction((tx) =>
      createOnlineOrder(tx, {
        source: 'WOOCOMMERCE',
        externalId: `seed:${index}`,
        externalNumber: String(5120 + index),
        customerName,
        phone,
        address,
        city,
        shippingFee: 60,
        prepaid: index % 4 === 0,
        items,
      }),
    );
    await prisma.syncJob.deleteMany();
    if (stage === 'NEW') continue;
    if (stage === 'PREPARING') {
      await prisma.onlineOrder.update({ where: { id: order.id }, data: { status: 'PREPARING' } });
      continue;
    }
    const carrier = index % 2 === 0 ? urgent : jnt;
    await prisma.onlineOrder.update({
      where: { id: order.id },
      data: {
        status: 'SHIPPED',
        shippedAt: daysAgo(deliveredDaysAgo + 2),
        createdAt: daysAgo(deliveredDaysAgo + 3),
        shipment: {
          create: {
            carrierId: carrier.id,
            trackingNumber: `${carrier.code.toUpperCase()}${700100 + index}`,
            fee: carrier.defaultFee,
            codAmount: order.prepaid ? 0 : order.total,
          },
        },
      },
    });
    if (stage === 'SHIPPED') continue;

    await prisma.$transaction((tx) => markDelivered(tx, order.id, daysAgo(deliveredDaysAgo)));
    if (stage === 'PARTIAL' && order.items.length > 1) {
      await prisma.$transaction((tx) => returnOrderItems(tx, order.id, [{ itemId: order.items[0].id, quantity: 1 }], admin.id));
    }
    if (stage === 'RETURNED') {
      await prisma.$transaction((tx) =>
        returnOrderItems(tx, order.id, order.items.map((item) => ({ itemId: item.id, quantity: item.quantity })), admin.id),
      );
    }
    if (stage === 'CLOSED') {
      await prisma.onlineOrder.update({ where: { id: order.id }, data: { status: 'CLOSED', closedAt: daysAgo(6) } });
    }
  }
  await prisma.syncJob.deleteMany();

  console.log('Seeded. Demo logins are listed at the top of prisma/seed.ts');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
