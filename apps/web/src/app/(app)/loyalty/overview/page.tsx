'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { Coins, Gift, Sparkles, Users } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp, formatDateTime, num } from '@/lib/format';
import { Button, Empty, Loading, PageHeader, Panel, PanelHeader, StatCard, StatGrid, cx } from '@/components/ui';
import { Donut, seriesColor } from '@/components/charts';
import { pointsKind, type LoyaltyOverview } from '@/components/loyalty';
import { useCan } from '@/components/shell';

const monthName = (month: string) => new Intl.DateTimeFormat('ar-EG', { month: 'short' }).format(new Date(`${month}-01T12:00:00`));

export default function LoyaltyPage() {
  const { data } = useSWR<LoyaltyOverview>('/loyalty/overview', fetcher);
  const mayEdit = useCan('settings');
  if (!data) return <Loading />;
  const { settings } = data;
  const top = Math.max(1, ...data.months.flatMap((month) => [month.earned, month.redeemed]));

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="برنامج النقاط"
        description={
          settings.enabled
            ? `كل ${num(settings.spendPerPoint)} ج.م بنقطة، والنقطة تساوي ${num(settings.pointValue)} ج.م عند الاستبدال، وبحد أقصى ${num(settings.maxRedeemPercent)}% من الفاتورة.`
            : 'البرنامج متوقف، ولا تُحتسب نقاط على الفواتير.'
        }
        actions={
          mayEdit && (
            <Link href="/settings?s=loyalty">
              <Button>{settings.enabled ? 'قواعد البرنامج' : 'تفعيل البرنامج'}</Button>
            </Link>
          )
        }
      />
      <StatGrid>
        <StatCard icon={Users} accent label="أعضاء البرنامج" value={num(data.members)} footer={`من ${num(data.customers)} عميل مسجّل`} />
        <StatCard icon={Coins} label="نقاط قائمة لدى العملاء" value={num(data.outstanding)} footer={`قيمتها ${egp(data.liability)}`} />
        <StatCard icon={Sparkles} label="مكتسبة هذا الشهر" value={num(data.earnedThisMonth)} />
        <StatCard icon={Gift} label="مستبدلة هذا الشهر" value={num(data.redeemedThisMonth)} footer={egp(data.redeemedThisMonth * settings.pointValue)} />
      </StatGrid>

      <div className="grid gap-4 lg:h-[calc(100dvh-23.6rem)] lg:min-h-80 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)_minmax(0,1fr)]">
        <Panel className="flex min-h-0 flex-col">
          <PanelHeader title="حركة النقاط" hint="آخر ستة أشهر" />
          <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">
            <div className="flex min-h-32 flex-1 items-end gap-3 border-b border-line">
              {data.months.map((month) => (
                <div key={month.month} className="flex h-full min-w-0 flex-1 items-end justify-center gap-1.5">
                  {[month.earned, month.redeemed].map((value, index) => (
                    <div key={index} className="flex h-full w-full max-w-7 flex-col justify-end">
                      {value > 0 && <span className="num mb-1 text-center text-[11.5px] font-semibold text-body">{num(value)}</span>}
                      <div className="rounded-t-[5px]" style={{ height: `${Math.max(value > 0 ? 3 : 0, (value / top) * 82)}%`, background: seriesColor(index) }} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex gap-3 pt-1.5">
              {data.months.map((month) => (
                <span key={month.month} className="min-w-0 flex-1 text-center text-[12.5px] text-muted">
                  {monthName(month.month)}
                </span>
              ))}
            </div>
            <div className="mt-3 flex gap-5 text-[13px] text-body">
              {['مكتسبة', 'مستبدلة'].map((label, index) => (
                <span key={label} className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-[3px]" style={{ background: seriesColor(index) }} aria-hidden />
                  {label}
                </span>
              ))}
            </div>
          </div>
        </Panel>

        <Panel className="flex min-h-0 flex-col">
          <PanelHeader title="المستويات" hint="حسب مجموع ما كسبه العميل" />
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            <div className="flex justify-center py-1">
              <Donut values={data.tiers.map((tier) => tier.members)} label="عضو" total={num(data.members)} />
            </div>
            <ul className="mt-3 space-y-2.5">
              {data.tiers.map((tier, index) => (
                <li key={tier.name} className="flex items-center gap-2.5 text-[14px]">
                  <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: seriesColor(index) }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{tier.name}</span>
                    <span className="num block text-[12.5px] text-muted">
                      من {num(tier.minPoints)} نقطة، يكسب ×{num(tier.multiplier)}
                    </span>
                  </span>
                  <span className="num font-semibold">{num(tier.members)}</span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>

        <Panel className="flex min-h-0 flex-col">
          <PanelHeader
            title="آخر الحركات"
            action={
              <Link href="/loyalty/members" className="text-[13.5px] font-semibold text-denim hover:underline">
                أرصدة العملاء
              </Link>
            }
          />
          {data.recent.length === 0 ? (
            <Empty title="لا توجد حركات نقاط" hint="تُسجَّل النقاط عند بيع فاتورة لعميل مسجّل برقم هاتفه." />
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line">
              {data.recent.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold">{entry.customer}</span>
                    <span className="block truncate text-[12.5px] text-muted">
                      {pointsKind[entry.kind]}
                      {entry.note ? `، ${entry.note}` : ''} <span className="num">{formatDateTime(entry.createdAt)}</span>
                    </span>
                  </span>
                  <span className={cx('num shrink-0 text-[15px] font-bold', entry.points > 0 ? 'text-ok' : 'text-selvedge')} dir="ltr">
                    {entry.points > 0 ? '+' : '−'}
                    {num(Math.abs(entry.points))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

