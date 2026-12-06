'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { FileSpreadsheet, Printer } from 'lucide-react';
import { download, fetcher } from '@/lib/api';
import { daysAgoIso, egp, formatDate, num, todayIso } from '@/lib/format';
import type { Statement } from '@/lib/types';
import { Button, Empty, Input, Loading, Modal, cx, table, useAction } from '@/components/ui';

interface Props {
  /** Whose statement this is, for the title and the printed page. */
  name: string;
  /** API path of the statement, without the date range. */
  path: string;
  /** Excel export path, already carrying the party's id. */
  exportPath: string;
  debitLabel: string;
  creditLabel: string;
  /** What a positive balance means, e.g. "علينا للمورد". */
  owedLabel: string;
  onClose: () => void;
}

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

/** A statement of account for a supplier or a customer: pick the period, read it, print it or take it to Excel. */
export function StatementModal({ name, path, exportPath, debitLabel, creditLabel, owedLabel, onClose }: Props) {
  const { busy, run } = useAction();
  const [from, setFrom] = useState(daysAgoIso(90));
  const [to, setTo] = useState(todayIso());
  const range = `from=${from}&to=${to}`;
  const { data } = useSWR<Statement>(from && to ? `${path}?${range}` : null, fetcher, { keepPreviousData: true });

  function print() {
    if (!data) return;
    const rows = data.rows
      .map((row) => `<tr><td>${formatDate(row.date)}</td><td>${escape(row.label)}</td><td>${row.debit ? num(row.debit) : ''}</td><td>${row.credit ? num(row.credit) : ''}</td><td>${num(row.balance)}</td></tr>`)
      .join('');
    const page = window.open('', '_blank', 'width=900,height=700');
    if (!page) return;
    page.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>كشف حساب ${escape(name)}</title>
<style>body{font-family:system-ui,'Segoe UI',Tahoma,sans-serif;margin:24px;color:#16191f}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 16px;color:#555}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #cfd4dc;padding:6px 8px;text-align:right}th{background:#f1f3f7}
td:nth-child(n+3){font-variant-numeric:tabular-nums;white-space:nowrap}tfoot td{font-weight:700;background:#f7f8fa}</style></head><body>
<h1>كشف حساب ${escape(name)}</h1><p>من ${from} إلى ${to}</p>
<table><thead><tr><th>التاريخ</th><th>البيان</th><th>${debitLabel}</th><th>${creditLabel}</th><th>الرصيد</th></tr></thead>
<tbody><tr><td></td><td>رصيد أول المدة</td><td></td><td></td><td>${num(data.opening)}</td></tr>${rows}</tbody>
<tfoot><tr><td></td><td>الإجمالي ورصيد آخر المدة</td><td>${num(data.totals.debit)}</td><td>${num(data.totals.credit)}</td><td>${num(data.closing)}</td></tr></tfoot></table>
<script>window.onload=function(){window.print()}<\/script></body></html>`);
    page.document.close();
  }

  return (
    <Modal
      title={`كشف حساب ${name}`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button className="me-auto" busy={busy} disabled={!data} onClick={() => run(() => download(`${exportPath}&${range}`, `كشف-${name}.xlsx`))}>
            <FileSpreadsheet className="size-4" aria-hidden />
            Excel
          </Button>
          <Button disabled={!data} onClick={print}>
            <Printer className="size-4" aria-hidden />
            طباعة
          </Button>
          <Button variant="primary" onClick={onClose}>
            إغلاق
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[13px] font-medium text-body">
          من
          <Input type="date" dir="ltr" className="mt-1.5 block w-40!" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="text-[13px] font-medium text-body">
          إلى
          <Input type="date" dir="ltr" className="mt-1.5 block w-40!" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
        </label>
        {data && (
          <dl className="ms-auto flex gap-6 text-end">
            <div>
              <dt className="text-[12.5px] text-muted">رصيد أول المدة</dt>
              <dd className="num font-medium text-ink">{egp(data.opening)}</dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-muted">{data.closing < 0 ? 'رصيد دائن' : owedLabel}</dt>
              <dd className={cx('num text-[20px] font-semibold', data.closing > 0 ? 'text-selvedge' : 'text-ok')}>{egp(Math.abs(data.closing))}</dd>
            </div>
          </dl>
        )}
      </div>

      <div className="mt-4 max-h-[46vh] overflow-auto rounded-[10px] border border-line">
        {!data ? (
          <Loading />
        ) : data.rows.length === 0 ? (
          <Empty title="مفيش حركات في الفترة دي" hint="غيّر التاريخ عشان تشوف حركات أقدم." />
        ) : (
          <table className={cx(table.table, 'min-w-[620px]')}>
            <thead className="sticky top-0 z-10">
              <tr className={table.headRow}>
                <th scope="col" className={table.th}>التاريخ</th>
                <th scope="col" className={table.th}>البيان</th>
                <th scope="col" className={cx(table.th, 'text-end')}>{debitLabel}</th>
                <th scope="col" className={cx(table.th, 'text-end')}>{creditLabel}</th>
                <th scope="col" className={cx(table.th, 'text-end')}>الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => (
                <tr key={index}>
                  <td className={cx(table.td, 'num whitespace-nowrap text-muted')}>{formatDate(row.date)}</td>
                  <td className={cx(table.td, 'text-body')}>{row.label}</td>
                  <td className={cx(table.td, 'num text-end text-ink')}>{row.debit ? num(row.debit) : ''}</td>
                  <td className={cx(table.td, 'num text-end text-ok')}>{row.credit ? num(row.credit) : ''}</td>
                  <td className={cx(table.td, 'num text-end font-medium text-ink')}>{num(row.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0">
              <tr className="bg-subtle font-semibold">
                <td className="px-4 py-3" colSpan={2}>الإجمالي</td>
                <td className="num px-4 py-3 text-end">{num(data.totals.debit)}</td>
                <td className="num px-4 py-3 text-end">{num(data.totals.credit)}</td>
                <td className="num px-4 py-3 text-end">{num(data.closing)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </Modal>
  );
}
