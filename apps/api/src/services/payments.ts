import type { PaymentMethod } from '@prisma/client';
import type { Tx } from '../db.js';
import { HttpError, money } from '../lib/http.js';
import { can, type AuthUser } from '../lib/auth.js';
import { postByMethod } from '../lib/accounts.js';
import { customerBalance } from '../lib/ledger.js';
import { getSetting } from '../lib/settings.js';

export interface PaymentPart {
  method: PaymentMethod;
  amount: number;
}

/**
 * How an invoice of `total` is settled. With no parts given it is one payment by `fallback`.
 * Parts must add up to the total exactly: change is worked out from the cash handed over, not stored here.
 */
export function resolvePayments(total: number, parts: PaymentPart[] | undefined, fallback: PaymentMethod): PaymentPart[] {
  if (total <= 0) return [];
  if (!parts?.length) return [{ method: fallback, amount: total }];
  const merged = new Map<PaymentMethod, number>();
  for (const part of parts) if (part.amount > 0) merged.set(part.method, money((merged.get(part.method) ?? 0) + part.amount));
  const sum = money([...merged.values()].reduce((a, b) => a + b, 0));
  if (Math.abs(sum - total) > 0.009) throw new HttpError(400, `طرق الدفع مجموعها ${sum} ج.م والفاتورة ${total} ج.م`);
  return [...merged.entries()].map(([method, amount]) => ({ method, amount }));
}

/** The method an invoice is filed under: the one that carried most of it. */
export const mainMethod = (parts: PaymentPart[], fallback: PaymentMethod) =>
  parts.length ? [...parts].sort((a, b) => b.amount - a.amount)[0].method : fallback;

export const partOf = (parts: PaymentPart[], method: PaymentMethod) => parts.find((part) => part.method === method)?.amount ?? 0;

/**
 * Selling on account. A cashier may do it only for a customer with a credit limit, and only inside it;
 * managers are not limited. Paying out of credit the customer already holds (a deposit) is always fine.
 */
export async function assertMayOwe(tx: Tx, customer: { id: string; name: string; creditLimit: unknown } | null, amount: number, user: AuthUser) {
  if (amount <= 0) return;
  if (!customer) throw new HttpError(400, 'البيع على الحساب محتاج عميل مسجّل برقم موبايله');
  const owedAfter = money((await customerBalance(tx, customer.id)) + amount);
  if (owedAfter <= 0 || can(user, 'unlimited')) return;
  if (customer.creditLimit === null) throw new HttpError(403, `${customer.name} ملوش حد آجل — البيع على الحساب محتاج المدير`);
  const limit = Number(customer.creditLimit);
  if (owedAfter > limit) throw new HttpError(403, `${customer.name} هيبقى عليه ${owedAfter} ج.م وحدّه ${limit} ج.م`);
}

/** Card, wallet and InstaPay money goes into the account set for it. Cash stays in the till; credit is the customer's account. */
export async function bankPayments(tx: Tx, parts: PaymentPart[], input: { note: string; refId: string; userId: string; kind?: string }) {
  for (const part of parts) {
    await postByMethod(tx, part.method, { amount: part.amount, kind: input.kind ?? 'SALE', note: input.note, refId: input.refId, userId: input.userId });
  }
}

/** Points a known customer earns on what they paid, when loyalty is on. */
export async function pointsFor(amount: number) {
  const loyalty = await getSetting('loyalty');
  return loyalty.enabled && loyalty.spendPerPoint > 0 ? Math.floor(amount / loyalty.spendPerPoint) : 0;
}

/** Hand money back for returned pieces, by the given method, and take back the points those pieces earned. */
export async function recordRefund(
  tx: Tx,
  input: { sale: { id: string; seq: number; customerId: string | null; pointsEarned: number; total: unknown }; amount: number; method: PaymentMethod; shiftId: string; user: AuthUser; reason?: string; pieces?: number },
) {
  if (input.amount < 0) return;
  if (input.method === 'CREDIT' && !input.sale.customerId) throw new HttpError(400, 'الفاتورة دي مش على حساب عميل');
  // Every return leaves a record, with its reason, even when no money moves (an even exchange).
  await tx.saleReturn.create({
    data: { saleId: input.sale.id, shiftId: input.shiftId, userId: input.user.id, amount: input.amount, method: input.method, reason: input.reason || null, pieces: input.pieces ?? 0 },
  });
  if (input.amount === 0) return;
  await postByMethod(tx, input.method, { amount: -input.amount, kind: 'SALE_REFUND', note: `مرتجع من فاتورة رقم ${input.sale.seq}`, refId: input.sale.id, userId: input.user.id });
  if (input.sale.customerId && input.sale.pointsEarned > 0 && Number(input.sale.total) > 0) {
    const lost = Math.min(input.sale.pointsEarned, Math.round((input.sale.pointsEarned * input.amount) / Number(input.sale.total)));
    if (lost > 0) {
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: input.sale.customerId } });
      await tx.customer.update({ where: { id: customer.id }, data: { points: Math.max(0, customer.points - lost) } });
    }
  }
}
