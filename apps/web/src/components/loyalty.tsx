import { Award } from 'lucide-react';
import { cx } from '@/components/ui';

export const pointsKind: Record<string, string> = { EARN: 'مكتسبة', REDEEM: 'استبدال', RETURN: 'مرتجع', BONUS: 'إضافة', ADJUST: 'خصم يدوي' };

const tierTones = ['bg-subtle text-body ring-line', 'bg-denim-soft text-denim-strong ring-denim/25', 'bg-warn-soft text-warn ring-warn/30', 'bg-ok/10 text-ok ring-ok/25'];

/** A customer's level, coloured by its place in the shop's list of levels. */
export function TierBadge({ name, index, className }: { name: string; index: number; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset', tierTones[Math.min(index, tierTones.length - 1)], className)}>
      <Award className="size-3.5" aria-hidden />
      {name}
    </span>
  );
}

export interface LoyaltyOverview {
  settings: import('@/lib/types').LoyaltySettings;
  members: number;
  customers: number;
  outstanding: number;
  liability: number;
  earnedThisMonth: number;
  redeemedThisMonth: number;
  months: { month: string; earned: number; redeemed: number }[];
  tiers: { name: string; minPoints: number; multiplier: number; members: number; points: number }[];
  top: { id: string; name: string; phone: string; points: number; lifetimePoints: number; tier: string; value: number; toNext: number | null; nextTier: string | null }[];
  recent: { id: string; points: number; balance: number; kind: string; note: string | null; createdAt: string; customer: string; phone: string }[];
}
