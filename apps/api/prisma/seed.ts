import bcrypt from 'bcryptjs';
import { prisma } from '../src/db.js';
import { createVariant, moveStock } from '../src/lib/stock.js';
import { setSetting } from '../src/lib/settings.js';
import { createOnlineOrder, markDelivered, returnOrderItems } from '../src/services/orders.js';
import { attachDemoImages } from './demo-images.js';
import { addDemoStaff } from './demo-staff.js';
import { addDemoLoyalty } from './demo-loyalty.js';

// Demo accounts for local development only. Change them before going live.
const DEMO_USERS = [
  { name: 'شريف', email: process.env.VERO_ADMIN_EMAIL ?? 'admin@vero.test', password: process.env.VERO_ADMIN_PASSWORD ?? 'vero-admin-2026', role: 'ADMIN' as const },
  { name: 'منة', email: process.env.VERO_CASHIER_EMAIL ?? 'cashier@vero.test', password: process.env.VERO_CASHIER_PASSWORD ?? 'vero-cashier-2026', role: 'CASHIER' as const },
  // Stocktake account: counts and edits stock, never sees cost prices.
  { name: 'مسؤول الجرد', email: process.env.VERO_STOCK_EMAIL ?? 'stock@vero.test', password: process.env.VERO_STOCK_PASSWORD ?? 'Gard-b878a1', role: 'STOCK' as const },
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
  'أزرق غامق': '#27405f',
  'أزرق فاتح': '#9db8d6',
  سماوي: '#bcd4ea',
  كاميل: '#b8854f',
  بني: '#6b4423',
  أحمر: '#a3262a',
};

// Menswear: a section, the classification under it, then the model.
const MODELS = [
  { code: 'VR-1001', name: 'قميص أكسفورد أبيض', section: 'قمصان', category: 'قمصان كاجوال', price: 650, cost: 380, colors: ['أبيض', 'سماوي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1002', name: 'قميص جينز', section: 'قمصان', category: 'قمصان كاجوال', price: 720, cost: 420, colors: ['أزرق جينز'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1003', name: 'قميص كاروهات فلانيل', section: 'قمصان', category: 'قمصان كاجوال', price: 690, cost: 400, colors: ['أحمر', 'كحلي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1004', name: 'قميص مخطط', section: 'قمصان', category: 'قمصان كاجوال', price: 620, cost: 350, colors: ['سماوي', 'أبيض'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1005', name: 'قميص كتان صيفي', section: 'قمصان', category: 'قمصان كتان', price: 780, cost: 460, colors: ['بيج', 'أبيض', 'زيتي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1006', name: 'قميص كتان نص كم', section: 'قمصان', category: 'قمصان كتان', price: 640, cost: 370, colors: ['أبيض', 'سماوي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1007', name: 'قميص كلاسيك سادة', section: 'قمصان', category: 'قمصان كلاسيك', price: 750, cost: 430, colors: ['أبيض', 'سماوي', 'أسود'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1008', name: 'قميص كلاسيك أسود', section: 'قمصان', category: 'قمصان كلاسيك', price: 770, cost: 440, colors: ['أسود'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1009', name: 'تيشيرت قطن سادة', section: 'تيشيرتات وبولو', category: 'تيشيرتات', price: 320, cost: 170, colors: ['أبيض', 'أسود', 'كحلي', 'رمادي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1010', name: 'تيشيرت أسود بيزك', section: 'تيشيرتات وبولو', category: 'تيشيرتات', price: 320, cost: 170, colors: ['أسود', 'رمادي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1011', name: 'تيشيرت أوفر سايز', section: 'تيشيرتات وبولو', category: 'تيشيرتات', price: 390, cost: 210, colors: ['بيج', 'أسود', 'زيتي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1012', name: 'تيشيرت مخطط', section: 'تيشيرتات وبولو', category: 'تيشيرتات', price: 360, cost: 190, colors: ['كحلي', 'أبيض'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1013', name: 'بولو بيكيه', section: 'تيشيرتات وبولو', category: 'بولو', price: 480, cost: 270, colors: ['كحلي', 'أبيض', 'أسود', 'زيتي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1014', name: 'بولو تريكو', section: 'تيشيرتات وبولو', category: 'بولو', price: 560, cost: 320, colors: ['بيج', 'كحلي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1015', name: 'جينز سليم أزرق', section: 'بناطيل', category: 'جينز', price: 820, cost: 480, colors: ['أزرق جينز', 'أزرق غامق'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1016', name: 'جينز أسود', section: 'بناطيل', category: 'جينز', price: 820, cost: 480, colors: ['أسود'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1017', name: 'جينز واسع فاتح', section: 'بناطيل', category: 'جينز', price: 860, cost: 500, colors: ['أزرق فاتح'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1018', name: 'بنطلون تشينو', section: 'بناطيل', category: 'تشينو وقماش', price: 690, cost: 390, colors: ['بيج', 'كحلي', 'زيتي'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1019', name: 'بنطلون كارجو', section: 'بناطيل', category: 'تشينو وقماش', price: 740, cost: 430, colors: ['زيتي', 'أسود', 'بيج'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1020', name: 'بنطلون كتان', section: 'بناطيل', category: 'تشينو وقماش', price: 710, cost: 410, colors: ['بيج', 'أبيض'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1021', name: 'بنطلون كلاسيك', section: 'بناطيل', category: 'بناطيل كلاسيك', price: 780, cost: 450, colors: ['أسود', 'رمادي', 'كحلي'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1022', name: 'شورت تشينو', section: 'بناطيل', category: 'شورتات', price: 420, cost: 230, colors: ['بيج', 'كحلي'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1023', name: 'شورت جينز', section: 'بناطيل', category: 'شورتات', price: 450, cost: 250, colors: ['أزرق جينز'], sizes: ['30', '32', '34', '36', '38'] },
  { code: 'VR-1024', name: 'بليزر كحلي', section: 'جواكت', category: 'بليزر', price: 1650, cost: 1000, colors: ['كحلي', 'أسود'], sizes: ['48', '50', '52', '54', '56'] },
  { code: 'VR-1025', name: 'بليزر كاجوال', section: 'جواكت', category: 'بليزر', price: 1550, cost: 950, colors: ['بيج', 'رمادي'], sizes: ['48', '50', '52', '54', '56'] },
  { code: 'VR-1026', name: 'جاكيت جلد', section: 'جواكت', category: 'جواكت جلد', price: 2200, cost: 1400, colors: ['أسود', 'بني'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1027', name: 'جاكيت جينز', section: 'جواكت', category: 'جواكت جينز', price: 980, cost: 580, colors: ['أزرق جينز', 'أسود'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1028', name: 'جاكيت بافر', section: 'جواكت', category: 'جواكت شتوي', price: 1450, cost: 880, colors: ['أسود', 'زيتي', 'كحلي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1029', name: 'جاكيت بومبر', section: 'جواكت', category: 'جواكت شتوي', price: 1150, cost: 700, colors: ['زيتي', 'أسود'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1030', name: 'بالطو صوف', section: 'جواكت', category: 'جواكت شتوي', price: 2600, cost: 1650, colors: ['كاميل', 'أسود', 'رمادي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1031', name: 'بلوفر صوف', section: 'تريكو وهوديز', category: 'بلوفرات', price: 760, cost: 440, colors: ['رمادي', 'كحلي', 'بيج'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1032', name: 'بلوفر هاي كول', section: 'تريكو وهوديز', category: 'بلوفرات', price: 820, cost: 480, colors: ['أسود', 'بيج'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1033', name: 'كارديجان', section: 'تريكو وهوديز', category: 'بلوفرات', price: 880, cost: 520, colors: ['رمادي', 'كاميل'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1034', name: 'هودي قطن', section: 'تريكو وهوديز', category: 'هوديز وسويت شيرت', price: 720, cost: 410, colors: ['رمادي', 'أسود', 'بيج'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1035', name: 'هودي أسود', section: 'تريكو وهوديز', category: 'هوديز وسويت شيرت', price: 720, cost: 410, colors: ['أسود'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1036', name: 'سويت شيرت', section: 'تريكو وهوديز', category: 'هوديز وسويت شيرت', price: 620, cost: 350, colors: ['رمادي', 'كحلي', 'زيتي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1037', name: 'بدلة كحلي', section: 'بدل', category: 'بدل كاملة', price: 4200, cost: 2700, colors: ['كحلي'], sizes: ['48', '50', '52', '54', '56'] },
  { code: 'VR-1038', name: 'بدلة سوداء', section: 'بدل', category: 'بدل كاملة', price: 4200, cost: 2700, colors: ['أسود'], sizes: ['48', '50', '52', '54', '56'] },
  { code: 'VR-1039', name: 'بدلة رمادي', section: 'بدل', category: 'بدل كاملة', price: 4400, cost: 2850, colors: ['رمادي'], sizes: ['48', '50', '52', '54', '56'] },
  { code: 'VR-1040', name: 'فيست بدلة', section: 'بدل', category: 'فيست', price: 950, cost: 560, colors: ['رمادي', 'كحلي'], sizes: ['48', '50', '52', '54', '56'] },
  { code: 'VR-1041', name: 'ترينج كامل', section: 'رياضي', category: 'ترينجات', price: 1100, cost: 650, colors: ['أسود', 'كحلي', 'رمادي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1042', name: 'بنطلون جوجر', section: 'رياضي', category: 'ترينجات', price: 520, cost: 290, colors: ['رمادي', 'أسود'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1043', name: 'تيشيرت رياضي', section: 'رياضي', category: 'تيشيرتات رياضية', price: 380, cost: 200, colors: ['أسود', 'كحلي'], sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  { code: 'VR-1044', name: 'سنيكرز أبيض', section: 'أحذية', category: 'أحذية كاجوال', price: 1350, cost: 820, colors: ['أبيض'], sizes: ['41', '42', '43', '44', '45'] },
  { code: 'VR-1045', name: 'سنيكرز كاجوال', section: 'أحذية', category: 'أحذية كاجوال', price: 1250, cost: 760, colors: ['أسود', 'رمادي'], sizes: ['41', '42', '43', '44', '45'] },
  { code: 'VR-1046', name: 'بوت جلد', section: 'أحذية', category: 'أحذية كاجوال', price: 1850, cost: 1150, colors: ['بني', 'أسود'], sizes: ['41', '42', '43', '44', '45'] },
  { code: 'VR-1047', name: 'حذاء كلاسيك جلد', section: 'أحذية', category: 'أحذية كلاسيك', price: 1650, cost: 1000, colors: ['أسود', 'بني'], sizes: ['41', '42', '43', '44', '45'] },
  { code: 'VR-1048', name: 'لوفر جلد', section: 'أحذية', category: 'أحذية كلاسيك', price: 1450, cost: 880, colors: ['بني', 'أسود'], sizes: ['41', '42', '43', '44', '45'] },
  { code: 'VR-1049', name: 'حزام جلد', section: 'إكسسوارات', category: 'أحزمة', price: 350, cost: 180, colors: ['أسود', 'بني'], sizes: ['95', '105', '115'] },
  { code: 'VR-1050', name: 'كرافتة حرير', section: 'إكسسوارات', category: 'كرافتات', price: 280, cost: 140, colors: ['كحلي', 'نبيتي', 'رمادي'], sizes: ['مقاس واحد'] },
  { code: 'VR-1051', name: 'محفظة جلد', section: 'إكسسوارات', category: 'محافظ', price: 420, cost: 220, colors: ['بني', 'أسود'], sizes: ['مقاس واحد'] },
  { code: 'VR-1052', name: 'كاب', section: 'إكسسوارات', category: 'كابات وكوفيات', price: 220, cost: 110, colors: ['أسود', 'بيج', 'كحلي'], sizes: ['مقاس واحد'] },
  { code: 'VR-1053', name: 'كوفية صوف', section: 'إكسسوارات', category: 'كابات وكوفيات', price: 320, cost: 170, colors: ['رمادي', 'كاميل'], sizes: ['مقاس واحد'] },
  { code: 'VR-1054', name: 'نظارة شمس', section: 'إكسسوارات', category: 'نظارات وساعات', price: 450, cost: 230, colors: ['أسود', 'بني'], sizes: ['مقاس واحد'] },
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
    prisma.onlinePosting.deleteMany(),
    prisma.accountEntry.deleteMany({ where: { kind: { in: ['CARRIER_SETTLEMENT', 'ORDER_REFUND'] } } }),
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

  await setSetting('store', { name: 'FERO STORE | فيرو ستور', phone: '', address: '', returnDays: 14, lowStockThreshold: 2, taxNumber: '', vatPercent: 0, monthlyTarget: 100000 });

  const [urgent, jnt] = await Promise.all([
    prisma.carrier.create({ data: { name: 'Urgent', code: 'urgent', adapter: 'URGENT', defaultFee: 65 } }),
    prisma.carrier.create({ data: { name: 'J&T Express', code: 'jnt', adapter: 'JNT', defaultFee: 60 } }),
  ]);

  for (const model of MODELS) {
    await prisma.$transaction(async (tx) => {
      const section = await tx.category.upsert({ where: { name: model.section }, create: { name: model.section }, update: {} });
      const category = await tx.category.upsert({ where: { name: model.category }, create: { name: model.category, parentId: section.id }, update: {} });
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
  await addDemoStaff(prisma);
  await addDemoLoyalty(prisma);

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
