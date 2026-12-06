'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Plus } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { num } from '@/lib/format';
import { Badge, Button, Field, Input, Loading, Modal, PageHeader, Select, TableCard, cx, table, useAction } from '@/components/ui';
import { useRange } from '@/components/range';
import { useCan } from '@/components/shell';
import { amount, groupLabels, type ChartAccount, type LedgerGroup } from '@/components/books';
import { LedgerModal } from '../ledger';

interface Trial {
  rows: { key: string; opening: number; debit: number; credit: number; closing: number }[];
  totals: { debit: number; credit: number; closingDebit: number; closingCredit: number };
}

const groups = Object.keys(groupLabels) as LedgerGroup[];

export default function ChartPage() {
  const { from, to, picker } = useRange();
  const { data: chart, mutate } = useSWR<ChartAccount[]>('/accounting/chart', fetcher);
  const { data: trial } = useSWR<Trial>(`/accounting/trial-balance?from=${from}&to=${to}`, fetcher, { keepPreviousData: true });
  const [group, setGroup] = useState<LedgerGroup | ''>('');
  const [ledger, setLedger] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const canEdit = useCan('treasury');
  const { run } = useAction();
  const moved = new Map(trial?.rows.map((row) => [row.key, row]));
  const rows = (chart ?? []).filter((account) => !group || account.group === group);

  const setKind = (account: ChartAccount, next: LedgerGroup) => run(() => api(`/accounting/accounts/${account.id}`, { method: 'PATCH', body: { group: next } }), 'اتحفظ').then(() => mutate());

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="دليل الحسابات وميزان المراجعة"
        description="كل حساب برصيد أول المدة وحركته المدينة والدائنة ورصيده. اضغط على أي حساب لفتح دفتر الأستاذ."
        actions={
          canEdit && (
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              حساب جديد
            </Button>
          )
        }
      />
      {picker}
      {!chart ? (
        <Loading />
      ) : (
        <TableCard
          title="الحسابات"
          tools={
            <Select value={group} onChange={(event) => setGroup(event.target.value as LedgerGroup | '')} className="w-56" aria-label="نوع الحساب">
              <option value="">كل الأنواع</option>
              {groups.map((entry) => (
                <option key={entry} value={entry}>
                  {groupLabels[entry]}
                </option>
              ))}
            </Select>
          }
        >
          <div className="max-h-[calc(100dvh-25.8rem)] min-h-64 overflow-auto">
            <table className={table.table}>
              <thead className="sticky top-0 z-[1]">
                <tr className={table.headRow}>
                  {['الكود', 'الحساب', 'النوع', 'أول المدة', 'مدين', 'دائن', 'الرصيد'].map((head) => (
                    <th key={head} className={table.th}>
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((account) => {
                  const row = moved.get(account.key);
                  const expense = account.key.startsWith('EXP:');
                  return (
                    <tr key={account.id} className={table.row} onClick={() => setLedger(account.key)}>
                      <td className={`${table.td} num text-muted`}>{account.code}</td>
                      <td className={`${table.td} font-medium`}>{account.name}</td>
                      <td className={table.td} onClick={(event) => expense && canEdit && event.stopPropagation()}>
                        {expense && canEdit ? (
                          <Select value={account.group} onChange={(event) => setKind(account, event.target.value as LedgerGroup)} className="h-9 w-52 py-0 text-[13.5px]" aria-label={`نوع ${account.name}`}>
                            <option value="OPEX">{groupLabels.OPEX}</option>
                            <option value="ADMIN">{groupLabels.ADMIN}</option>
                          </Select>
                        ) : (
                          <Badge>{groupLabels[account.group]}</Badge>
                        )}
                      </td>
                      <td className={`${table.td} num`}>{row?.opening ? amount(row.opening) : ''}</td>
                      <td className={`${table.td} num`}>{row?.debit ? num(row.debit) : ''}</td>
                      <td className={`${table.td} num`}>{row?.credit ? num(row.credit) : ''}</td>
                      <td className={cx(table.td, 'num font-semibold', account.balance < 0 && 'text-selvedge')}>{account.balance ? amount(account.balance) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
              {trial && !group && (
                <tfoot className="sticky bottom-0 bg-subtle font-semibold">
                  <tr>
                    <td className={table.td} colSpan={4}>
                      إجمالي حركة الفترة
                    </td>
                    <td className={`${table.td} num`}>{num(trial.totals.debit)}</td>
                    <td className={`${table.td} num`}>{num(trial.totals.credit)}</td>
                    <td className={table.td}>{trial.totals.debit === trial.totals.credit ? <Badge tone="ok">الميزان متزن</Badge> : <Badge tone="alert">غير متزن</Badge>}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </TableCard>
      )}
      {ledger && <LedgerModal account={ledger} from={from} to={to} onClose={() => setLedger(null)} />}
      {adding && <NewAccount onClose={() => setAdding(false)} onDone={() => (setAdding(false), mutate())} />}
    </div>
  );
}

function NewAccount({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [group, setGroup] = useState<LedgerGroup>('OPEX');
  const { busy, run } = useAction();
  const save = async () => (await run(() => api('/accounting/accounts', { body: { name, group } }), 'اتضاف الحساب')) && onDone();
  return (
    <Modal
      title="حساب جديد"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={name.trim().length < 2} onClick={save}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="اسم الحساب">
          <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
        </Field>
        <Field label="النوع" hint="حساب المصاريف يظهر كبند عند تسجيل أي مصروف.">
          <Select value={group} onChange={(event) => setGroup(event.target.value as LedgerGroup)}>
            {groups.map((entry) => (
              <option key={entry} value={entry}>
                {groupLabels[entry]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}
