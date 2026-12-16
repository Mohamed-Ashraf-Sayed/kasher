import type { PointsKind } from '@prisma/client';
import type { Tx } from '../db.js';
import { getSetting, type LoyaltySettings, type LoyaltyTier } from '../lib/settings.js';

/** The level a customer has reached with the points they earned over time. */
export function tierOf(lifetimePoints: number, loyalty: LoyaltySettings): LoyaltyTier & { next: LoyaltyTier | null } {
  const tiers = [...loyalty.tiers].sort((one, other) => one.minPoints - other.minPoints);
  let index = 0;
  tiers.forEach((tier, at) => {
    if (lifetimePoints >= tier.minPoints) index = at;
  });
  return { ...tiers[index], next: tiers[index + 1] ?? null };
}

/** Points earned on what was paid: the shop's rate, raised by the customer's level. */
export async function pointsFor(amount: number, lifetimePoints = 0) {
  const loyalty = await getSetting('loyalty');
  if (!loyalty.enabled || !(loyalty.spendPerPoint > 0)) return 0;
  return Math.floor((amount / loyalty.spendPerPoint) * tierOf(lifetimePoints, loyalty).multiplier);
}

/**
 * The one place a customer's points change, so every movement leaves a line in their history.
 * Returns what actually moved: a balance never goes below zero.
 */
export async function movePoints(
  tx: Tx,
  input: { customerId: string; points: number; kind: PointsKind; saleId?: string | null; note?: string | null; userId?: string | null },
) {
  if (!input.points) return 0;
  await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${input.customerId} FOR UPDATE`;
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: input.customerId }, select: { points: true } });
  const moved = Math.max(input.points, -customer.points);
  if (!moved) return 0;
  const balance = customer.points + moved;
  const counts = moved > 0 && (input.kind === 'EARN' || input.kind === 'BONUS');
  // Points taken back on a return come off the lifetime figure too, so a returned invoice does not lift a level.
  const lifetime = counts ? { increment: moved } : input.kind === 'RETURN' ? { decrement: -moved } : undefined;
  await tx.customer.update({ where: { id: input.customerId }, data: { points: balance, ...(lifetime ? { lifetimePoints: lifetime } : {}) } });
  if (input.kind === 'RETURN') await tx.customer.updateMany({ where: { id: input.customerId, lifetimePoints: { lt: 0 } }, data: { lifetimePoints: 0 } });
  await tx.pointsEntry.create({
    data: { customerId: input.customerId, points: moved, balance, kind: input.kind, saleId: input.saleId ?? null, note: input.note ?? null, userId: input.userId ?? null },
  });
  return moved;
}
