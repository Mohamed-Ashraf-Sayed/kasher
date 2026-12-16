import type { MovementReason, Prisma } from '@prisma/client';
import type { Tx } from '../db.js';
import { HttpError } from './http.js';

/** Queue a push to the WordPress store. One pending job per target is enough. */
export async function enqueueSync(tx: Tx, type: 'PUSH_PRODUCT' | 'PUSH_IMAGES' | 'PUSH_STOCK' | 'PUSH_ORDER' | 'PUSH_RETURNS' | 'PUSH_REFUND' | 'PUSH_EXCHANGE' | 'PUSH_COUPON', targetId: string) {
  const pending = await tx.syncJob.findFirst({ where: { type, targetId, status: 'PENDING' } });
  if (!pending) await tx.syncJob.create({ data: { type, targetId } });
}

interface MoveInput {
  variantId: string;
  delta: number;
  reason: MovementReason;
  refId?: string;
  note?: string;
  userId?: string;
  /** Online orders already happened on the website, so they may not be refused. */
  allowNegative?: boolean;
  /** Stock that just came from the website must not be echoed back to it. */
  skipSync?: boolean;
}

/** The only place stock quantities change: updates the count, logs the movement, queues the sync. */
export async function moveStock(tx: Tx, input: MoveInput) {
  if (input.delta === 0) return;
  const variant = await tx.variant.update({
    where: { id: input.variantId },
    data: { quantity: { increment: input.delta } },
    include: { product: { select: { name: true } } },
  });
  if (variant.quantity < 0 && !input.allowNegative) {
    throw new HttpError(
      409,
      `الكمية غير كافية: ${variant.product.name} (${variant.color} / ${variant.size}) — المتاح ${variant.quantity - input.delta}`,
    );
  }
  await tx.stockMovement.create({
    data: {
      variantId: input.variantId,
      delta: input.delta,
      balance: variant.quantity,
      reason: input.reason,
      refId: input.refId,
      note: input.note,
      userId: input.userId,
    },
  });
  if (!input.skipSync) await enqueueSync(tx, 'PUSH_STOCK', input.variantId);
}

/** Create a variant and give it its tag barcode: "2" followed by a 7-digit running number. */
export async function createVariant(tx: Tx, data: Omit<Prisma.VariantUncheckedCreateInput, 'barcode' | 'barcodeSeq'>) {
  const variant = await tx.variant.create({ data });
  const barcode = String(20_000_000 + variant.barcodeSeq);
  return tx.variant.update({ where: { id: variant.id }, data: { barcode } });
}
