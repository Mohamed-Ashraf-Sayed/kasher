import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma, type Tx } from '../db.js';
import { HttpError, money } from '../lib/http.js';
import { couponDiscount } from '../lib/pricing.js';
import { getSetting } from '../lib/settings.js';
import { movePoints, tierOf } from './loyalty.js';
import { createOnlineOrder } from './orders.js';
import { audit } from '../lib/audit.js';

const subject = z.string().regex(/^[a-f0-9]{64}$/);
const digest = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

export async function storeBalance(raw: unknown) {
  const body = z.object({ subject, code: z.string().trim().max(32).optional() }).parse(raw);
  const settings = await getSetting('loyalty');
  return prisma.$transaction(async tx => {
    if (body.code) {
      const claimed = await tx.storeLink.updateMany({
        where: { codeHash: digest(body.code.replace(/[- ]/g, '').toUpperCase()), subject: null, validUntil: { gt: new Date() } },
        data: { subject: body.subject, codeHash: null, linkedAt: new Date(), validUntil: null },
      });
      if (!claimed.count) throw new HttpError(409, 'الكود غير صالح أو انتهت صلاحيته.');
      await audit(tx, undefined, 'customer.link', 'تم ربط حساب الموقع بنقاط العميل');
    }
    const link = await tx.storeLink.findUnique({ where: { subject: body.subject }, include: { customer: true } });
    if (!link) return { enabled: settings.enabled, linked: false };
    const { points, lifetimePoints } = link.customer;
    return { enabled: settings.enabled, linked: true, points, tier: tierOf(lifetimePoints, settings).name,
      minRedeem: settings.minRedeem, pointValue: settings.pointValue, maxPercent: settings.maxRedeemPercent,
      spendPerPoint: settings.spendPerPoint };
  });
}

const cart = z.object({
  subject: subject.optional(),
  coupon: z.string().trim().max(30).default(''),
  points: z.number().int().min(0).max(100000000).default(0),
  items: z.array(z.object({ sku: z.string().min(1).max(150), quantity: z.number().int().min(1).max(99), price: z.number().nonnegative() })).min(1).max(60),
});
const commit = cart.extend({
  stamp: z.string().length(64), wooOrderId: z.number().int().positive(),
  customerName: z.string().min(2).max(100), phone: z.string().regex(/^01[0125]\d{8}$/),
  address: z.string().min(5).max(400), city: z.string().min(1), shippingFee: z.number().nonnegative(),
});

async function priceCart(tx: Tx, body: z.infer<typeof cart>, reserve: boolean) {
  const variants = await tx.variant.findMany({ where: { sku: { in: body.items.map(l => l.sku) }, product: { active: true } }, include: { product: true } });
  if (variants.length !== body.items.length) throw new HttpError(409, 'راجع الأصناف المتاحة في الحقيبة.');
  const gross = body.items.map(line => {
    const v = variants.find(item => item.sku === line.sku)!;
    if (v.quantity < line.quantity || Number(v.product.webPrice ?? v.price ?? v.product.salePrice ?? v.product.price) !== line.price)
      throw new HttpError(409, 'السعر أو المخزون اتغير. راجع الحقيبة.');
    return Math.round(line.price * 100) * line.quantity;
  });
  const cents = gross.reduce((a,b) => a+b,0);
  const subtotal = cents/100;
  if (reserve) await tx.$queryRaw`SELECT id FROM "Coupon" WHERE "webAuto" OR code = ${body.coupon.toUpperCase()} ORDER BY id FOR UPDATE`;
  let best = body.coupon ? await couponDiscount(tx,body.coupon,subtotal) : null;
  const offers = await tx.coupon.findMany({ where: { webAuto:true, active:true, minTotal:{lte:subtotal} }, orderBy:{code:'asc'} });
  for (const coupon of offers) {
    if ((coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) || (coupon.expiresAt && coupon.expiresAt < new Date())) continue;
    const amount = money(Math.min(subtotal, Number(coupon.value) * (coupon.type === 'PERCENT' ? subtotal/100 : 1)));
    if (amount > (best?.amount ?? 0)) best = { coupon, amount };
  }
  const discount = best?.amount ?? 0;
  const linked = body.subject ? await tx.storeLink.findUnique({ where: { subject:body.subject } }) : null;
  const loyalty = await getSetting('loyalty');
  const pointsDiscount = money(body.points * loyalty.pointValue);
  if (body.points) {
    if (!linked || !loyalty.enabled) throw new HttpError(409,'اربط حسابك ببرنامج الولاء أولًا.');
    if (reserve) await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${linked.customerId} FOR UPDATE`;
    const c = await tx.customer.findUniqueOrThrow({ where:{id:linked.customerId} });
    if (c.points < body.points || body.points < loyalty.minRedeem) throw new HttpError(409,'راجع رصيدك والحد الأدنى لاستخدام النقاط.');
    if (pointsDiscount > money((subtotal-discount)*loyalty.maxRedeemPercent/100))
      throw new HttpError(409,`النقاط تغطي حتى ${loyalty.maxRedeemPercent}% من قيمة القطع بعد الخصم.`);
  }
  const net = cents - Math.round((discount + pointsDiscount)*100);
  // Allocate whole piastres and whole points, including any remainder, exactly once.
  let weight = cents, due = net, points = body.points;
  const items = body.items.map(({sku,quantity},i) => {
    const total = weight ? Math.round(due*gross[i]/weight) : 0;
    const pointShare = weight ? Math.round(points*gross[i]/weight) : 0;
    weight -= gross[i]; due -= total; points -= pointShare;
    return { sku, quantity, total: total/100, unitPrice: Math.floor(total/quantity)/100, extraCents: total%quantity, pointShare };
  });
  const quote = { subtotal, couponCode: best?.coupon.code ?? '', automatic: best?.coupon.webAuto ?? false, discount,
    points:body.points, pointsDiscount, net: net/100, items };
  return { quote: {...quote, stamp:digest(JSON.stringify([quote,body.subject]))}, customerId:linked?.customerId, coupon:best?.coupon };
}

export function storeQuote(raw: unknown) {
  const body = cart.parse(raw);
  return prisma.$transaction(async tx => (await priceCart(tx,body,false)).quote);
}

export function commitStoreOrder(raw: unknown) {
  const body = commit.parse(raw);
  const externalId = 'woo:' + body.wooOrderId;
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${externalId}))`;
    const existing = await tx.onlineOrder.findUnique({ where:{externalId} });
    if (existing) return { total:Number(existing.total), number:existing.seq };
    const { quote, customerId, coupon } = await priceCart(tx,body,true);
    if (body.stamp !== quote.stamp) throw new HttpError(409,'العرض اتغير. راجع الخصم قبل تأكيد الطلب.');
    const rate = await tx.shippingRate.findFirst({where:{governorate:body.city,carrierId:null}});
    if (!rate || Number(rate.fee)!==body.shippingFee) throw new HttpError(409,'تكلفة الشحن اتغيرت.');
    const order = await createOnlineOrder(tx, { ...body, items:quote.items, customerId, externalId, externalNumber:String(body.wooOrderId),
      source:'WOOCOMMERCE', requireStock:true, prepaid:false, checkout:true,
      couponCode:quote.couponCode, couponDiscount:quote.discount, pointsRedeemed:body.points, pointsDiscount:quote.pointsDiscount });
    if (coupon) await tx.coupon.update({ where:{id:coupon.id}, data:{usedCount:{increment:1}} });
    if (body.points && customerId) await movePoints(tx,{customerId,points:-body.points,kind:'REDEEM',note:`طلب الموقع رقم ${body.wooOrderId}`});
    return {total:Number(order.total), number:order.seq};
  },{timeout:15000});
}
