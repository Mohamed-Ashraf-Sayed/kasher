'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Minus, Plus } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num } from '@/lib/format';
import { Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, SearchField, cx, useAction } from '@/components/ui';
import { TierBadge, pointsKind, type LoyaltyOverview } from '@/components/loyalty';
import { useCan } from '@/components/shell';

interface Member {
  id: string;
  name: string;
  phone: string;
  points: number;
  lifetimePoints: number;
  tier: string;
  multiplier: number;
  nextTier: string | null;
  toNext: number | null;
  value: number;
  entries: { id: string; points: number; balance: number; kind: string; note: string | null; createdAt: string }[];
}

export default function LoyaltyMembersPage() {
  const { data, mutate } = useSWR<LoyaltyOverview>('/loyalty/overview', fetcher);
  const mayAdjust = useCan('unlimited');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState<1 | -1 | null>(null);
  const shown = (data?.top ?? []).filter((member) => !query || member.name.includes(query) || member.phone.includes(query));
  const current = data?.top.find((member) => member.id === selected) ?? shown[0];
  const { data: member, mutate: reload } = useSWR<Member>(current ? `/loyalty/customers/${current.id}` : null, fetcher, { keepPreviousData: true });
  if (!data) return <Loading />;
  const tierIndex = (name: string) => data.tiers.findIndex((tier) => tier.name === name);
  const tier = member ? data.tiers[tierIndex(member.tier)] : undefined;
  const next = member?.nextTier ? data.tiers[tierIndex(member.nextTier)] : undefined;
  const progress = member && tier && next ? Math.min(100, Math.round(((member.lifetimePoints - tier.minPoints) / (next.minPoints - tier.minPoints)) * 100)) : 100;

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader title="أرصدة العملاء" description="رصيد كل عميل من النقاط ومستواه، وسجل ما كسبه وما استبدله." />
      {data.top.length === 0 ? (
        <Panel>
          <Empty title="لا يوجد عملاء لديهم نقاط" hint="يكسب العميل نقاطه عند تسجيل رقم هاتفه على الفاتورة." />
        </Panel>
      ) : (
        <div className="grid gap-4 lg:h-[calc(100dvh-12.7rem)] lg:min-h-80 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <Panel className="flex min-h-0 flex-col">
            <div className="p-3">
              <SearchField value={query} onChange={setQuery} placeholder="اسم العميل أو رقم هاتفه" label="بحث في العملاء" />
            </div>
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line">
              {shown.map((entry) => (
                <li key={entry.id}>
                  <button type="button" aria-current={entry.id === current?.id} onClick={() => setSelected(entry.id)} className={cx('flex w-full items-center gap-3 px-4 py-3 text-start', entry.id === current?.id ? 'bg-denim-soft' : 'hover:bg-hover')}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{entry.name}</span>
                      <span className="num block text-[13px] text-muted" dir="ltr">
                        {entry.phone}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="num text-[15px] font-bold">{num(entry.points)}</span>
                      <TierBadge name={entry.tier} index={tierIndex(entry.tier)} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Panel>

          {member && (
            <Panel className="flex min-h-0 flex-col">
              <div className="flex flex-wrap items-start gap-x-8 gap-y-4 border-b border-line px-6 py-5">
                <div className="min-w-56 flex-1">
                  <h2 className="flex items-center gap-2 text-[18px] font-bold">
                    {member.name}
                    <TierBadge name={member.tier} index={tierIndex(member.tier)} />
                  </h2>
                  <p className="num mt-0.5 text-[13.5px] text-muted" dir="ltr" style={{ textAlign: 'start' }}>
                    {member.phone}
                  </p>
                  <div className="mt-4 max-w-md">
                    <div className="h-2 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="التقدم نحو المستوى التالي">
                      <div className="h-full rounded-full bg-denim" style={{ width: `${progress}%` }} />
                    </div>
                    <p className="mt-1.5 text-[13px] text-muted">
                      {member.nextTier ? (
                        <>
                          باقٍ <span className="num font-semibold text-ink">{num(member.toNext ?? 0)}</span> نقطة للمستوى {member.nextTier}
                        </>
                      ) : (
                        'أعلى مستوى في البرنامج'
                      )}
                      ، ويكسب الآن ×<span className="num">{num(member.multiplier)}</span>
                    </p>
                  </div>
                </div>
                <div className="text-end">
                  <p className="text-[13px] text-muted">الرصيد الحالي</p>
                  <p className="num text-[30px] leading-9 font-bold text-ink">{num(member.points)}</p>
                  <p className="num text-[13.5px] text-muted">يساوي {egp(member.value)}</p>
                  {mayAdjust && (
                    <div className="mt-3 flex justify-end gap-2">
                      <Button size="sm" onClick={() => setAdjusting(-1)} disabled={member.points === 0}>
                        <Minus className="size-4" aria-hidden />
                        خصم نقاط
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => setAdjusting(1)}>
                        <Plus className="size-4" aria-hidden />
                        إضافة نقاط
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_5rem_5rem] gap-3 border-b border-line bg-subtle px-6 py-2 text-[13px] font-semibold text-muted">
                <span>الحركة</span>
                <span className="text-end">النقاط</span>
                <span className="text-end">الرصيد</span>
              </div>
              {member.entries.length === 0 ? (
                <Empty title="لا توجد حركات" />
              ) : (
                <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
                  {member.entries.map((entry) => (
                    <li key={entry.id} className="grid grid-cols-[minmax(0,1fr)_5rem_5rem] items-center gap-3 px-6 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-[14.5px] font-medium">
                          {pointsKind[entry.kind]}
                          {entry.note ? `، ${entry.note}` : ''}
                        </span>
                        <span className="num block text-[12.5px] text-muted">{formatDateTime(entry.createdAt)}</span>
                      </span>
                      <span className={cx('num text-end text-[15px] font-bold', entry.points > 0 ? 'text-ok' : 'text-selvedge')} dir="ltr">
                        {entry.points > 0 ? '+' : '−'}
                        {num(Math.abs(entry.points))}
                      </span>
                      <span className="num text-end text-[14.5px] text-body">{num(entry.balance)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      )}
      {adjusting && member && (
        <AdjustModal
          member={member}
          sign={adjusting}
          onClose={() => setAdjusting(null)}
          onDone={() => {
            setAdjusting(null);
            mutate();
            reload();
          }}
        />
      )}
    </div>
  );
}

function AdjustModal({ member, sign, onClose, onDone }: { member: Member; sign: 1 | -1; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [points, setPoints] = useState('');
  const [note, setNote] = useState('');
  const count = Math.floor(Number(points) || 0);
  const valid = count > 0 && note.trim().length >= 2 && (sign > 0 || count <= member.points);
  return (
    <Modal
      title={sign > 0 ? `إضافة نقاط إلى ${member.name}` : `خصم نقاط من ${member.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!valid}
            onClick={async () => (await run(() => api(`/loyalty/customers/${member.id}/adjust`, { body: { points: sign * count, note: note.trim() } }), sign > 0 ? 'أُضيفت النقاط' : 'خُصمت النقاط')) && onDone()}
          >
            {sign > 0 ? 'إضافة' : 'خصم'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="عدد النقاط" hint={sign < 0 ? `الرصيد الحالي ${num(member.points)} نقطة` : undefined}>
          <Input autoFocus type="number" min={1} dir="ltr" value={points} onChange={(event) => setPoints(event.target.value)} />
        </Field>
        <Field label="السبب">
          <Input value={note} maxLength={120} placeholder={sign > 0 ? 'هدية عيد ميلاد' : 'تصحيح خطأ'} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
