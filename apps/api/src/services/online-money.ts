import { z } from 'zod';
import type { Shipment } from '@prisma/client';
import type { Tx } from '../db.js';
import { can, type AuthUser } from '../lib/auth.js';
import { postEntry } from '../lib/accounts.js';
import { audit } from '../lib/audit.js';
import { HttpError, money } from '../lib/http.js';
import type { AccountSettings } from '../lib/settings.js';

export const onlinePayment = z.object({
  operationId: z.string().uuid(),
  source: z.string().trim().min(1),
  reference: z.string().trim().max(80).optional(),
});
export const onlineAmount = z.number().min(0).max(99999999.99).refine(n => money(n) === n, 'اكتب المبلغ بالجنيه والقرش فقط');

export function outstanding(s: Pick<Shipment, 'codAmount' | 'fee' | 'deducted' | 'remitted'>) {
  return money(Number(s.codAmount) - Number(s.fee) - Number(s.deducted) - Number(s.remitted));
}

type Payment = z.infer<typeof onlinePayment>;
type Document = { id: string; createdAt: Date };

/** The caller owns the transaction, including the document, stock and outbox. */
export async function postOnlineMoney(tx: Tx, user: AuthUser, payment: Payment | undefined,
  doc: Document, amount: number, note: string, refundOrderId?: string) {
  if (!amount) return;
  if (!payment) throw new HttpError(400, 'اختار حساب العملية قبل التأكيد');
  const { operationId, source } = payment;
  const kind = refundOrderId ? 'ORDER_REFUND' : 'CARRIER_SETTLEMENT';
  const reference = payment.reference?.trim().toUpperCase() || null;
  let method: string;
  let accountName: string;
  let accountId: string | null = null;
  if (source === 'CARRIER') {
    if (!refundOrderId || !can(user, 'treasury')) throw new HttpError(403, 'الخصم من شركة الشحن محتاج مدير');
    await tx.$queryRaw`SELECT id FROM "Shipment" WHERE "orderId" = ${refundOrderId} FOR UPDATE`;
    const shipment = await tx.shipment.findUnique({
      where: { orderId: refundOrderId },
      include: { carrier: { select: { name: true } }, order: { select: { deliveredAt: true } } },
    });
    if (!shipment?.order.deliveredAt || shipment.settlementId || outstanding(shipment) < -amount)
      throw new HttpError(409, 'المبلغ أكبر من صافي التحصيل المتبقي عند شركة الشحن لهذا الطلب');
    await tx.shipment.update({ where: { id: shipment.id }, data: { deducted: { increment: -amount } } });
    method = 'CARRIER';
    accountName = shipment.carrier.name;
  } else {
    const mapping = (await tx.setting.findUnique({ where: { key: 'accounts' } }))?.value as AccountSettings | undefined;
    const id = source === 'INSTAPAY' ? mapping?.INSTAPAY : source;
    if (!id) throw new HttpError(400, 'اربط إنستاباي بحساب البنك أولًا');
    const account = await tx.account.findUnique({ where: { id } });
    if (!account?.active) throw new HttpError(400, 'الحساب غير موجود أو موقوف');
    if (!can(user, 'treasury') && (source !== mapping?.safe || account.type !== 'SAFE'))
      throw new HttpError(403, 'رد المبلغ من الحساب ده محتاج مدير');
    method = source === 'INSTAPAY' ? 'INSTAPAY' : account.type;
    accountId = id;
    accountName = account.name;
  }
  const posting = await tx.onlinePosting.create({ data: {
    operationId, refId: doc.id, kind, method, accountId, accountName, amount, note, reference,
    createdAt: doc.createdAt, userId: user.id, userName: user.name,
  } });
  const memo = [`#${posting.seq}`, note, method === 'INSTAPAY' ? 'إنستاباي' : '', reference, user.name].filter(Boolean).join(' · ');
  if (accountId) await postEntry(tx, {
    kind, accountId, amount, hideBalance: !can(user, 'treasury'), note: memo, refId: doc.id, userId: user.id, createdAt: doc.createdAt,
  });
  await audit(tx, user, refundOrderId ? 'order.refund.post' : 'carrier.settle',
    `${memo} · ${accountName} · ${amount} ج.م`);
  return posting;
}

export async function recordOrderRefund(tx: Tx, user: AuthUser, payment: Payment | undefined,
  order: { id: string; seq: number }, amount: number, shippingCost: number, note: string) {
  if (!amount && !shippingCost) return;
  const refund = await tx.orderRefund.create({ data: { orderId: order.id, amount, shippingCost, note, userId: user.id } });
  await postOnlineMoney(tx, user, payment, refund, -money(amount + shippingCost),
    `طلب W-${String(order.seq).padStart(5, '0')} · ${note}${shippingCost ? ' · شحن مرتجع ' + shippingCost + ' ج.م' : ''}`, order.id);
}
