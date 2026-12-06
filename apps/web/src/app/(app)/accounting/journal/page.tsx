'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Plus, Trash2 } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, formatDate, num, todayIso } from '@/lib/format';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Select, TableCard, useAction } from '@/components/ui';
import { useRange } from '@/components/range';
import { useCan } from '@/components/shell';
import { groupLabels, type ChartAccount } from '@/components/books';

interface Journal {
  count: number;
  total: number;
  entries: {
    id: string;
    date: string;
    source: string;
    memo: string;
    manual: { id: string; seq: number; kind: string } | null;
    lines: { key: string; code: string; name: string; partner: string | null; debit: number; credit: number }[];
  }[];
}

export default function JournalPage() {
  const { from, to, picker } = useRange();
  const [account, setAccount] = useState('');
  const { data: chart } = useSWR<ChartAccount[]>('/accounting/chart', fetcher);
  const { data, mutate } = useSWR<Journal>(`/accounting/journal?from=${from}&to=${to}${account ? `&account=${encodeURIComponent(account)}` : ''}`, fetcher, { keepPreviousData: true });
  const [adding, setAdding] = useState<'MANUAL' | 'OPENING' | null>(null);
  const canEdit = useCan('treasury');
  const { run } = useAction();

  const remove = (entry: Journal['entries'][number]) =>
    entry.manual && window.confirm(`حذف القيد رقم ${entry.manual.seq}؟`) && run(() => api(`/accounting/entries/${entry.manual!.id}`, { method: 'DELETE' }), 'اتحذف القيد').then(() => mutate());

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="قيود اليومية"
        description="كل فاتورة ومصروف وسداد وتوريد يظهر هنا كقيد مزدوج من تلقاء نفسه. القيود اليدوية للأرصدة الافتتاحية والتسويات."
        actions={
          canEdit && (
            <>
              <Button onClick={() => setAdding('OPENING')}>رصيد افتتاحي</Button>
              <Button variant="primary" onClick={() => setAdding('MANUAL')}>
                <Plus className="size-4" aria-hidden />
                قيد يدوي
              </Button>
            </>
          )
        }
      />
      {picker}
      {!data ? (
        <Loading />
      ) : (
        <TableCard
          title={`${num(data.count)} قيد — ${egp(data.total)}`}
          tools={
            <Select value={account} onChange={(event) => setAccount(event.target.value)} className="w-64" aria-label="الحساب">
              <option value="">كل الحسابات</option>
              {chart?.map((row) => (
                <option key={row.key} value={row.key}>
                  {row.code} — {row.name}
                </option>
              ))}
            </Select>
          }
        >
          {data.entries.length === 0 ? (
            <Empty title="لا توجد قيود في الفترة" />
          ) : (
            <ul className="max-h-[calc(100dvh-25.8rem)] min-h-64 divide-y divide-line overflow-y-auto">
              {data.entries.map((entry) => (
                <li key={entry.id} className="grid gap-x-6 gap-y-2 px-2 py-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2">
                      <span className="num text-[13px] text-muted">{formatDate(entry.date)}</span>
                      <Badge tone={entry.manual ? 'denim' : 'neutral'}>{entry.source}</Badge>
                      {entry.manual && canEdit && (
                        <button type="button" aria-label={`حذف القيد رقم ${entry.manual.seq}`} onClick={() => remove(entry)} className="ms-auto grid size-8 place-items-center rounded-tag text-muted hover:bg-selvedge-soft hover:text-selvedge">
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </p>
                    <p className="mt-1 text-[14.5px] font-medium">{entry.memo}</p>
                  </div>
                  <table className="w-full text-[14px]">
                    <tbody>
                      {entry.lines.map((line, index) => (
                        <tr key={index}>
                          <td className={`py-0.5 ${line.credit ? 'ps-8' : ''}`}>
                            <span className="num me-2 text-[13px] text-faint">{line.code}</span>
                            {line.name}
                            {line.partner && <span className="text-muted"> — {line.partner}</span>}
                          </td>
                          <td className="num w-28 py-0.5 text-end">{line.debit ? num(line.debit) : ''}</td>
                          <td className="num w-28 py-0.5 text-end text-muted">{line.credit ? num(line.credit) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </li>
              ))}
            </ul>
          )}
        </TableCard>
      )}
      {adding && chart && <NewEntry kind={adding} chart={chart.filter((row) => row.manual && row.key !== 'OPENING')} onClose={() => setAdding(null)} onDone={() => (setAdding(null), mutate())} />}
    </div>
  );
}

interface Draft {
  key: string;
  side: 'debit' | 'credit';
  value: string;
}

function NewEntry({ kind, chart, onClose, onDone }: { kind: 'MANUAL' | 'OPENING'; chart: ChartAccount[]; onClose: () => void; onDone: () => void }) {
  const opening = kind === 'OPENING';
  const [date, setDate] = useState(todayIso);
  const [memo, setMemo] = useState(opening ? 'رصيد افتتاحي' : '');
  const [lines, setLines] = useState<Draft[]>(opening ? [{ key: '', side: 'debit', value: '' }] : [{ key: '', side: 'debit', value: '' }, { key: '', side: 'credit', value: '' }]);
  const { busy, run } = useAction();
  const set = (index: number, change: Partial<Draft>) => setLines(lines.map((line, at) => (at === index ? { ...line, ...change } : line)));
  const sum = (side: Draft['side']) => lines.filter((line) => line.side === side).reduce((total, line) => total + (Number(line.value) || 0), 0);
  const filled = lines.filter((line) => line.key && Number(line.value) > 0);
  const balanced = opening || Math.abs(sum('debit') - sum('credit')) < 0.01;
  const ready = memo.trim().length >= 2 && filled.length >= (opening ? 1 : 2) && balanced;

  const save = async () => {
    const body = { date, memo, kind, lines: filled.map((line) => ({ key: line.key, [line.side]: Number(line.value) })) };
    if (await run(() => api('/accounting/entries', { body }), 'اتسجّل القيد')) onDone();
  };

  return (
    <Modal
      wide
      title={opening ? 'رصيد افتتاحي' : 'قيد يدوي'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!ready} onClick={save}>
            تسجيل القيد
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[11rem_minmax(0,1fr)]">
        <Field label="التاريخ">
          <Input type="date" dir="ltr" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />
        </Field>
        <Field label="البيان">
          <Input value={memo} maxLength={200} onChange={(event) => setMemo(event.target.value)} />
        </Field>
      </div>
      {opening && <p className="mt-3 text-[14px] text-muted">اكتب رصيد الحساب عند بداية العمل بالنظام، والطرف المقابل يُقيَّد على حساب «أرصدة افتتاحية». أرصدة الخزنة والعملاء والموردين والمخزون تُسجَّل من شاشاتها.</p>}
      <div className="mt-4 space-y-2">
        {lines.map((line, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_7.5rem_8.5rem] gap-2">
            <Select value={line.key} onChange={(event) => set(index, { key: event.target.value })} aria-label="الحساب">
              <option value="">اختر الحساب</option>
              {chart.map((row) => (
                <option key={row.key} value={row.key}>
                  {row.code} — {row.name} ({groupLabels[row.group]})
                </option>
              ))}
            </Select>
            <Select value={line.side} onChange={(event) => set(index, { side: event.target.value as Draft['side'] })} aria-label="الطرف">
              <option value="debit">مدين</option>
              <option value="credit">دائن</option>
            </Select>
            <Input type="number" min={0} dir="ltr" inputMode="decimal" placeholder="المبلغ" value={line.value} onChange={(event) => set(index, { value: event.target.value })} aria-label="المبلغ" />
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between">
        <Button size="sm" variant="quiet" onClick={() => setLines([...lines, { key: '', side: 'credit', value: '' }])}>
          <Plus className="size-4" aria-hidden />
          سطر جديد
        </Button>
        {!opening && (
          <p className="text-[14px]">
            مدين <span className="num font-semibold">{num(sum('debit'))}</span> · دائن <span className="num font-semibold">{num(sum('credit'))}</span>{' '}
            {balanced ? <Badge tone="ok">متزن</Badge> : <Badge tone="alert">الفرق {num(Math.abs(sum('debit') - sum('credit')))}</Badge>}
          </p>
        )}
      </div>
    </Modal>
  );
}
