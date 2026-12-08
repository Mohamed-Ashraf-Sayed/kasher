'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Ban, Clock3, HandCoins, PackageOpen } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDateTime, num, orderNumber } from '@/lib/format';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, PanelHeader, StatCard, StatGrid, cx, useAction } from '@/components/ui';
import { Donut, seriesColor } from '@/components/charts';

interface Line {
  itemId: string;
  name: string;
  sku: string;
  color: string;
  size: string;
  quantity: number;
  unitPrice: number;
}

interface WebReturn {
  id: string;
  seq: number;
  status: 'PENDING' | 'RECEIVED' | 'REJECTED';
  source: 'WEBSITE' | 'STAFF';
  reason: string | null;
  note: string | null;
  items: Line[];
  pieces: number;
  value: number;
  refund: number;
  createdAt: string;
  decidedAt: string | null;
  order: { id: string; seq: number; externalNumber: string | null; customerName: string; phone: string; status: string; prepaid: boolean };
}

interface Data {
  pending: number;
  receivedThisMonth: number;
  refundedThisMonth: number;
  rejected: number;
  reasons: { reason: string; pieces: number; count: number }[];
  models: { name: string; pieces: number }[];
  list: WebReturn[];
}

const statuses = {
  PENDING: { label: 'بانتظار الاستلام', tone: 'warn' },
  RECEIVED: { label: 'تم الاستلام', tone: 'ok' },
  REJECTED: { label: 'مرفوض', tone: 'alert' },
} as const;

const filters = [
  ['ALL', 'الكل'],
  ['PENDING', 'بانتظار الاستلام'],
  ['RECEIVED', 'تم الاستلام'],
  ['REJECTED', 'مرفوض'],
] as const;

export default function WebReturnsPage() {
  const { data, mutate } = useSWR<Data>('/online-returns', fetcher, { refreshInterval: 60_000 });
  const [filter, setFilter] = useState<(typeof filters)[number][0]>('ALL');
  const [receiving, setReceiving] = useState<WebReturn | null>(null);
  const [rejecting, setRejecting] = useState<WebReturn | null>(null);
  if (!data) return <Loading />;
  const shown = data.list.filter((entry) => filter === 'ALL' || entry.status === filter);
  const done = () => (setReceiving(null), setRejecting(null), mutate());
  const pieces = data.reasons.reduce((sum, entry) => sum + entry.pieces, 0);

  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader title="مرتجعات الموقع" description="طلبات المرتجع الواردة من الموقع وما استُلم من طلبات الأونلاين، مع سبب كل مرتجع وحالته." />
      <StatGrid>
        <StatCard icon={Clock3} accent={data.pending > 0} label="بانتظار الاستلام" value={num(data.pending)} footer="طلبات لم تصل قطعها بعد" />
        <StatCard icon={PackageOpen} label="قطع عادت هذا الشهر" value={num(data.receivedThisMonth)} />
        <StatCard icon={HandCoins} label="مردود للعملاء هذا الشهر" value={egp(data.refundedThisMonth)} />
        <StatCard icon={Ban} label="طلبات مرفوضة" value={num(data.rejected)} />
      </StatGrid>

      <div className="grid gap-4 lg:h-[calc(100dvh-24.6rem)] lg:min-h-80 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel className="flex min-h-0 flex-col">
          <PanelHeader
            title="المرتجعات"
            action={
              <div className="flex gap-1 rounded-tag bg-subtle p-1 ring-1 ring-line ring-inset" role="group" aria-label="حالة المرتجع">
                {filters.map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={cx('h-8 rounded-[6px] px-3 text-[13px] font-semibold whitespace-nowrap', filter === value ? 'bg-surface text-denim-strong shadow-xs' : 'text-muted hover:text-ink')}>
                    {label}
                  </button>
                ))}
              </div>
            }
          />
          {shown.length === 0 ? (
            <Empty title="لا توجد مرتجعات" hint="يظهر هنا كل طلب مرتجع يرسله العميل من الموقع، وكل مرتجع يُسجَّل على طلب أونلاين." />
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line">
              {shown.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                      {entry.order.customerName}
                      <span className="num text-[13px] font-medium text-muted" dir="ltr">
                        {orderNumber(entry.order.seq)}
                      </span>
                      <Badge tone={statuses[entry.status].tone}>{statuses[entry.status].label}</Badge>
                      <Badge tone={entry.source === 'WEBSITE' ? 'denim' : 'neutral'}>{entry.source === 'WEBSITE' ? 'من الموقع' : 'سُجّل في المحل'}</Badge>
                    </p>
                    <p className="mt-0.5 truncate text-[13.5px] text-body">
                      {entry.items.map((line) => `${line.name} (${line.color} / ${line.size}) × ${line.quantity}`).join('، ')}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted">
                      {entry.reason ?? 'بدون سبب'}
                      {entry.note ? `، ${entry.note}` : ''} <span className="num">{formatDateTime(entry.createdAt)}</span>
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="num text-[15px] font-bold">{num(entry.pieces)} قطعة</p>
                    <p className="num text-[13px] text-muted">{egp(entry.status === 'RECEIVED' ? entry.refund : entry.value)}</p>
                  </div>
                  {entry.status === 'PENDING' && (
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => setRejecting(entry)}>
                        رفض
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => setReceiving(entry)}>
                        استلام القطع
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="flex min-h-0 flex-col">
          <PanelHeader title="أسباب المرتجع" hint="بعدد القطع" />
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            {data.reasons.length === 0 ? (
              <Empty title="لا توجد بيانات" />
            ) : (
              <>
                <div className="flex items-center gap-5">
                  <Donut values={data.reasons.slice(0, 4).map((entry) => entry.pieces)} label="قطعة" total={num(pieces)} />
                  <ul className="min-w-0 flex-1 space-y-2">
                    {data.reasons.slice(0, 6).map((entry, index) => (
                      <li key={entry.reason} className="flex items-center gap-2 text-[14px]">
                        <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: index < 4 ? seriesColor(index) : 'var(--color-line-strong)' }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{entry.reason}</span>
                        <span className="num font-semibold">{num(entry.pieces)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                {data.models.length > 0 && (
                  <>
                    <h3 className="mt-5 mb-2 text-[14.5px] font-bold text-ink">أكثر الموديلات رجوعًا</h3>
                    <ul className="space-y-2">
                      {data.models.map((model) => (
                        <li key={model.name} className="text-[14px]">
                          <div className="flex justify-between gap-3">
                            <span className="min-w-0 truncate">{model.name}</span>
                            <span className="num font-semibold">{num(model.pieces)}</span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-hover">
                            <div className="h-full rounded-full bg-denim" style={{ width: `${(model.pieces / data.models[0].pieces) * 100}%` }} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        </Panel>
      </div>
      {receiving && <ReceiveModal entry={receiving} onClose={() => setReceiving(null)} onDone={done} />}
      {rejecting && <RejectModal entry={rejecting} onClose={() => setRejecting(null)} onDone={done} />}
    </div>
  );
}

function ReceiveModal({ entry, onClose, onDone }: { entry: WebReturn; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  // A parcel refused at the door was never paid for, so nothing is handed back by default.
  const wasPaid = entry.order.prepaid || entry.order.status !== 'SHIPPED';
  const [refund, setRefund] = useState(String(wasPaid ? entry.value : 0));
  const [shipping, setShipping] = useState('');
  const amount = Number(refund) || 0;
  return (
    <Modal
      title={`استلام مرتجع ${entry.order.customerName}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={amount < 0 || amount > entry.value}
            onClick={async () =>
              (await run(
                () => api(`/orders/${entry.order.id}/return`, { body: { items: entry.items.map((line) => ({ itemId: line.itemId, quantity: line.quantity })), refundAmount: amount, returnShippingCost: Number(shipping) || 0, requestId: entry.id } }),
                'عادت القطع إلى المخزون',
              )) && onDone()
            }
          >
            تأكيد الاستلام
          </Button>
        </>
      }
    >
      <ul className="mb-4 divide-y divide-line rounded-tag border border-line">
        {entry.items.map((line) => (
          <li key={line.itemId} className="flex justify-between gap-3 px-3 py-2 text-[14px]">
            <span className="min-w-0 truncate">
              {line.name} <span className="text-muted">({line.color} / {line.size})</span>
            </span>
            <span className="num font-semibold">× {num(line.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="mb-3 text-[13.5px] text-muted">السبب: {entry.reason ?? 'بدون سبب'}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="المبلغ المردود للعميل" hint={`قيمة القطع ${egp(entry.value)}`}>
          <Input type="number" min={0} max={entry.value} dir="ltr" value={refund} onChange={(event) => setRefund(event.target.value)} />
        </Field>
        <Field label="تكلفة شحن المرتجع على المحل">
          <Input type="number" min={0} dir="ltr" placeholder="0" value={shipping} onChange={(event) => setShipping(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function RejectModal({ entry, onClose, onDone }: { entry: WebReturn; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [note, setNote] = useState('');
  return (
    <Modal
      title={`رفض مرتجع ${entry.order.customerName}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={note.trim().length < 2} onClick={async () => (await run(() => api(`/online-returns/${entry.id}/reject`, { body: { note: note.trim() } }), 'رُفض طلب المرتجع')) && onDone()}>
            رفض الطلب
          </Button>
        </>
      }
    >
      <Field label="سبب الرفض">
        <Input autoFocus value={note} maxLength={200} placeholder="انتهت فترة المرتجع" onChange={(event) => setNote(event.target.value)} />
      </Field>
    </Modal>
  );
}
