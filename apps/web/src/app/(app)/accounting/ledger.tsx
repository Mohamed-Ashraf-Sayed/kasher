'use client';

import useSWR from 'swr';
import { fetcher } from '@/lib/api';
import { formatDate, num } from '@/lib/format';
import { Empty, Loading, Modal, table } from '@/components/ui';
import { amount } from '@/components/books';

interface Ledger {
  account: { code: string; name: string };
  opening: number;
  closing: number;
  count: number;
  rows: { id: string; date: string; source: string; memo: string; debit: number; credit: number; balance: number }[];
}

/** One account's page in the ledger: every movement and the balance after it. */
export function LedgerModal({ account, from, to, onClose }: { account: string; from?: string; to?: string; onClose: () => void }) {
  const query = new URLSearchParams({ account, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data } = useSWR<Ledger>(`/accounting/ledger?${query}`, fetcher);
  return (
    <Modal wide title={data ? `دفتر الأستاذ — ${data.account.code} ${data.account.name}` : 'دفتر الأستاذ'} onClose={onClose}>
      {!data ? (
        <Loading />
      ) : (
        <>
          <dl className="mb-3 grid grid-cols-3 gap-3 text-[14px]">
            {(
              [
                ['رصيد أول المدة', amount(data.opening)],
                ['عدد الحركات', num(data.count)],
                ['رصيد آخر المدة', amount(data.closing)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-tag bg-subtle px-3 py-2 ring-1 ring-line">
                <dt className="text-[13px] text-muted">{label}</dt>
                <dd className="num text-[16px] font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          {data.rows.length === 0 ? (
            <Empty title="لا توجد حركات على الحساب في الفترة" />
          ) : (
            <div className="max-h-[52dvh] overflow-auto rounded-tag ring-1 ring-line">
              <table className={table.table}>
                <thead className="sticky top-0">
                  <tr className={table.headRow}>
                    {['التاريخ', 'البيان', 'مدين', 'دائن', 'الرصيد'].map((head) => (
                      <th key={head} className={table.th}>
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, index) => (
                    <tr key={`${row.id}-${index}`}>
                      <td className={`${table.td} num whitespace-nowrap text-muted`}>{formatDate(row.date)}</td>
                      <td className={table.td}>
                        <span className="text-[13px] text-muted">{row.source}</span>
                        <span className="block">{row.memo}</span>
                      </td>
                      <td className={`${table.td} num`}>{row.debit ? num(row.debit) : ''}</td>
                      <td className={`${table.td} num`}>{row.credit ? num(row.credit) : ''}</td>
                      <td className={`${table.td} num font-semibold`}>{amount(row.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
