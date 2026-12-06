'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Building2, CircleCheck, Scale, TriangleAlert, Wallet } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp, todayIso } from '@/lib/format';
import { Badge, Field, Input, Loading, PageHeader, Panel, StatCard, StatGrid } from '@/components/ui';
import { ShareBar, StatementSection, TotalLine, type StatementRow } from '@/components/books';
import { LedgerModal } from '../ledger';

interface Sheet {
  assets: StatementRow[];
  liabilities: StatementRow[];
  equity: StatementRow[];
  totals: { assets: number; liabilities: number; equity: number };
}

export default function BalancePage() {
  const [to, setTo] = useState(todayIso);
  const { data } = useSWR<Sheet>(`/accounting/balance-sheet?to=${to}`, fetcher, { keepPreviousData: true });
  const [ledger, setLedger] = useState<string | null>(null);
  const pick = (key: string) => !['EARLIER', 'YEAR'].includes(key) && setLedger(key);
  const balanced = data ? Math.abs(data.totals.assets - data.totals.liabilities - data.totals.equity) < 0.01 : true;

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="الميزانية العمومية"
        description="ما يملكه المحل وما عليه في تاريخ محدد: الأصول في جهة، والالتزامات وحقوق الملكية في الجهة الأخرى."
        actions={
          <div className="w-44">
            <Field label="حتى تاريخ">
              <Input type="date" dir="ltr" max={todayIso()} value={to} onChange={(event) => event.target.value && setTo(event.target.value)} />
            </Field>
          </div>
        }
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <StatGrid>
            <StatCard icon={Building2} accent label="إجمالي الأصول" value={egp(data.totals.assets)} />
            <StatCard icon={Wallet} label="الالتزامات" value={egp(data.totals.liabilities)} />
            <StatCard icon={Scale} label="حقوق الملكية" value={egp(data.totals.equity)} />
            <article className="rounded-card bg-surface p-5 shadow-xs">
              <h3 className="mb-3 text-[14px] font-medium text-body">توزيع الأصول</h3>
              <ShareBar parts={data.assets.filter((row) => row.amount > 0).map((row) => ({ label: row.name, value: row.amount })).sort((a, b) => b.value - a.value).slice(0, 3)} />
            </article>
          </StatGrid>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel className="flex flex-col lg:max-h-[calc(100dvh-24.5rem)] lg:min-h-72">
              <div className="min-h-0 flex-1 overflow-y-auto pb-2">
                <StatementSection title="الأصول" rows={data.assets} total={data.totals.assets} totalLabel="إجمالي الأصول" onPick={pick} />
              </div>
            </Panel>
            <Panel className="flex flex-col lg:max-h-[calc(100dvh-24.5rem)] lg:min-h-72">
              <div className="min-h-0 flex-1 overflow-y-auto pb-2">
                <StatementSection title="الالتزامات" rows={data.liabilities} total={data.totals.liabilities} totalLabel="إجمالي الالتزامات" onPick={pick} />
                <StatementSection title="حقوق الملكية" rows={data.equity} total={data.totals.equity} totalLabel="إجمالي حقوق الملكية" onPick={pick} />
              </div>
              <div className="border-t border-line bg-subtle py-1.5">
                <TotalLine label="الالتزامات وحقوق الملكية" value={data.totals.liabilities + data.totals.equity} strong>
                  {balanced ? (
                    <Badge tone="ok">
                      <CircleCheck className="size-3.5" aria-hidden /> متزنة
                    </Badge>
                  ) : (
                    <Badge tone="alert">
                      <TriangleAlert className="size-3.5" aria-hidden /> غير متزنة
                    </Badge>
                  )}
                </TotalLine>
              </div>
            </Panel>
          </div>
        </>
      )}
      {ledger && <LedgerModal account={ledger} to={to} onClose={() => setLedger(null)} />}
    </div>
  );
}
