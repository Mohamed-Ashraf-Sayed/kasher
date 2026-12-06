'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Coins, HandCoins, Receipt, TrendingUp } from 'lucide-react';
import { fetcher } from '@/lib/api';
import { egp } from '@/lib/format';
import { Loading, PageHeader, Panel, PanelHeader, StatCard, StatGrid } from '@/components/ui';
import { useRange } from '@/components/range';
import { MonthsChart, ShareBar, StatementSection, TotalLine, type MonthResult, type StatementRow } from '@/components/books';
import { LedgerModal } from '../ledger';

interface Section {
  rows: StatementRow[];
  total: number;
}

interface Income {
  revenue: Section;
  cogs: Section;
  gross: number;
  operating: Section;
  admin: Section;
  net: number;
  months: MonthResult[];
}

export default function IncomePage() {
  const { from, to, picker } = useRange();
  const { data } = useSWR<Income>(`/accounting/income?from=${from}&to=${to}`, fetcher, { keepPreviousData: true });
  const [ledger, setLedger] = useState<string | null>(null);

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader title="قائمة الدخل" description="الإيرادات وتكلفة البضاعة والمصاريف التشغيلية والعمومية، وصافي الربح أو الخسارة عن الفترة." />
      {picker}
      {!data ? (
        <Loading />
      ) : (
        <>
          <StatGrid>
            <StatCard icon={Receipt} label="صافي الإيرادات" value={egp(data.revenue.total)} footer="بعد المرتجعات والضريبة" />
            <StatCard icon={TrendingUp} label="مجمل الربح" value={egp(data.gross)} footer={data.revenue.total > 0 ? `${Math.round((data.gross / data.revenue.total) * 100)}% من الإيرادات` : undefined} />
            <StatCard icon={HandCoins} label="المصاريف" value={egp(data.operating.total + data.admin.total)} footer={`تشغيلية ${egp(data.operating.total)} · عمومية ${egp(data.admin.total)}`} />
            <StatCard icon={Coins} accent={data.net >= 0} tone={data.net < 0 ? 'alert' : undefined} label={data.net < 0 ? 'صافي الخسارة' : 'صافي الربح'} value={egp(Math.abs(data.net))} />
          </StatGrid>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
            <Panel className="flex flex-col lg:max-h-[calc(100dvh-28.8rem)] lg:min-h-64">
              <div className="min-h-0 flex-1 overflow-y-auto pb-3">
                <StatementSection title="الإيرادات" rows={data.revenue.rows} total={data.revenue.total} totalLabel="صافي الإيرادات" onPick={setLedger} />
                <StatementSection title="تكلفة المبيعات" rows={data.cogs.rows} total={data.cogs.total} totalLabel="إجمالي تكلفة المبيعات" onPick={setLedger} />
                <TotalLine label="مجمل الربح" value={data.gross} strong />
                <StatementSection title="المصاريف التشغيلية" rows={data.operating.rows} total={data.operating.total} totalLabel="إجمالي المصاريف التشغيلية" onPick={setLedger} />
                <StatementSection title="المصاريف العمومية والإدارية" rows={data.admin.rows} total={data.admin.total} totalLabel="إجمالي المصاريف العمومية" onPick={setLedger} />
              </div>
              <div className="border-t border-line bg-subtle py-1.5">
                <TotalLine label={data.net < 0 ? 'صافي الخسارة' : 'صافي الربح'} value={data.net} strong />
              </div>
            </Panel>
            <div className="space-y-4 lg:max-h-[calc(100dvh-28.8rem)] lg:overflow-y-auto">
              <Panel>
                <PanelHeader title="آخر ستة شهور" />
                <div className="px-6 pb-5">
                  <MonthsChart months={data.months} />
                </div>
              </Panel>
              <Panel>
                <PanelHeader title="أين ذهبت المصاريف" />
                <div className="px-6 pb-5">
                  {data.operating.total + data.admin.total > 0 ? (
                    <ShareBar parts={[...data.operating.rows, ...data.admin.rows].map((row) => ({ label: row.name, value: row.amount })).sort((a, b) => b.value - a.value)} />
                  ) : (
                    <p className="text-[14px] text-muted">لم تُسجَّل مصاريف في الفترة.</p>
                  )}
                </div>
              </Panel>
            </div>
          </div>
        </>
      )}
      {ledger && <LedgerModal account={ledger} from={from} to={to} onClose={() => setLedger(null)} />}
    </div>
  );
}
