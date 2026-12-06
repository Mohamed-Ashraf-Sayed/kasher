'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { ArrowDownToLine, ArrowUpFromLine, Coins, Landmark, PieChart, Plus, UserRound } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, num, todayIso } from '@/lib/format';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, PanelHeader, Select, StatCard, StatGrid, cx, useAction } from '@/components/ui';
import { Donut, seriesColor } from '@/components/charts';
import { useCan } from '@/components/shell';
import { useAccounts } from '@/components/accounts';
import { amount, type ChartAccount } from '@/components/books';

interface Partner {
  id: string;
  name: string;
  phone: string | null;
  sharePercent: number;
  active: boolean;
  capital: number;
  current: number;
}

interface State {
  partners: Partner[];
  shares: number;
  result: number;
  distributed: number;
  undistributed: number;
  opening: number;
}

type Action = { kind: 'partner'; partner?: Partner } | { kind: 'capital' | 'withdraw'; partner: Partner } | { kind: 'distribute' };

export default function PartnersPage() {
  const { data, mutate } = useSWR<State>('/accounting/partners', fetcher);
  const [action, setAction] = useState<Action | null>(null);
  const canEdit = useCan('treasury');
  const { busy, run } = useAction();
  const done = () => (setAction(null), mutate());
  const active = data?.partners.filter((partner) => partner.active) ?? [];
  const capitalize = () =>
    window.confirm(`تحويل الأرصدة الافتتاحية (${egp(data!.opening)}) إلى رأس مال الشركاء حسب نسبهم؟`) && run(() => api('/accounting/opening/capitalize', { body: {} }), 'الأرصدة الافتتاحية أصبحت رأس مال').then(() => mutate());

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="الشركاء ورأس المال"
        description="نسبة كل شريك ورأس ماله وحسابه الجاري، وتوزيع الأرباح أو تحميل الخسائر حسب النسب."
        actions={
          canEdit && (
            <>
              <Button onClick={() => setAction({ kind: 'partner' })}>
                <Plus className="size-4" aria-hidden />
                شريك جديد
              </Button>
              <Button variant="primary" disabled={!data || data.undistributed === 0 || active.length === 0} onClick={() => setAction({ kind: 'distribute' })}>
                <PieChart className="size-4" aria-hidden />
                {data && data.undistributed < 0 ? 'تحميل الخسائر' : 'توزيع الأرباح'}
              </Button>
            </>
          )
        }
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <StatGrid>
            <StatCard icon={Landmark} accent label="رأس المال" value={egp(data.partners.reduce((sum, partner) => sum + partner.capital, 0))} footer={`${num(active.length)} شريك`} />
            <StatCard icon={Coins} tone={data.result < 0 ? 'alert' : undefined} label={data.result < 0 ? 'خسائر منذ البداية' : 'أرباح منذ البداية'} value={egp(Math.abs(data.result))} />
            <StatCard icon={PieChart} label="أرباح وُزّعت" value={egp(data.distributed)} />
            <StatCard icon={ArrowDownToLine} tone={data.undistributed < 0 ? 'alert' : undefined} label={data.undistributed < 0 ? 'خسائر لم تُحمَّل' : 'أرباح لم تُوزَّع'} value={egp(Math.abs(data.undistributed))} />
          </StatGrid>
          {data.opening > 0 && canEdit && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-card bg-denim-soft px-5 py-3 text-[14.5px] ring-1 ring-denim/20">
              <p className="min-w-0 flex-1">
                المحل بدأ بأرصدة افتتاحية قيمتها <span className="num font-semibold">{egp(data.opening)}</span> (مخزون ونقدية) لم تُنسب لأحد بعد.
              </p>
              <Button busy={busy} disabled={active.length === 0} onClick={capitalize}>
                اجعلها رأس مال الشركاء
              </Button>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <Panel className="flex flex-col lg:max-h-[calc(100dvh-25rem)] lg:min-h-72">
              <PanelHeader title="الشركاء" hint={Math.abs(data.shares - 100) < 0.01 ? undefined : `مجموع النسب ${num(data.shares)}% — يجب أن يكون 100% قبل التوزيع`} />
              {data.partners.length === 0 ? (
                <Empty title="لم يُسجَّل شركاء" hint="أضف صاحب المحل والشركاء ونسبة كل منهم." />
              ) : (
                <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
                  {data.partners.map((partner, index) => (
                    <li key={partner.id} className={cx('flex flex-wrap items-center gap-x-5 gap-y-2 px-6 py-3.5', !partner.active && 'opacity-60')}>
                      <span className="grid size-10 shrink-0 place-items-center rounded-full text-white" style={{ background: seriesColor(index) }}>
                        <UserRound className="size-5" aria-hidden />
                      </span>
                      <button type="button" disabled={!canEdit} onClick={() => setAction({ kind: 'partner', partner })} className="min-w-0 flex-1 text-start">
                        <span className="block truncate text-[15px] font-semibold">{partner.name}</span>
                        <span className="text-[13px] text-muted">
                          <span className="num">{num(partner.sharePercent)}%</span> من الأرباح{!partner.active && ' — موقوف'}
                        </span>
                      </button>
                      <dl className="flex gap-6 text-[14px]">
                        <div>
                          <dt className="text-[13px] text-muted">رأس المال</dt>
                          <dd className="num font-semibold">{amount(partner.capital)}</dd>
                        </div>
                        <div>
                          <dt className="text-[13px] text-muted">الحساب الجاري</dt>
                          <dd className={cx('num font-semibold', partner.current < 0 && 'text-selvedge')}>{amount(partner.current)}</dd>
                        </div>
                      </dl>
                      {canEdit && (
                        <span className="flex gap-2">
                          <Button size="sm" onClick={() => setAction({ kind: 'capital', partner })}>
                            <ArrowDownToLine className="size-4" aria-hidden />
                            رأس مال
                          </Button>
                          <Button size="sm" onClick={() => setAction({ kind: 'withdraw', partner })}>
                            <ArrowUpFromLine className="size-4" aria-hidden />
                            مسحوبات
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel>
              <PanelHeader title="نسب الشركاء" />
              <div className="flex items-center gap-5 px-6 pb-5">
                <Donut values={active.map((partner) => partner.sharePercent)} label="المجموع" total={`${num(data.shares)}%`} />
                <ul className="min-w-0 flex-1 space-y-2 text-[14px]">
                  {active.map((partner, index) => (
                    <li key={partner.id} className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: seriesColor(index) }} />
                      <span className="min-w-0 flex-1 truncate">{partner.name}</span>
                      <span className="num font-semibold">{num(partner.sharePercent)}%</span>
                    </li>
                  ))}
                  {Math.abs(data.shares - 100) >= 0.01 && <li><Badge tone="warn">المتبقي {num(100 - data.shares)}%</Badge></li>}
                </ul>
              </div>
            </Panel>
          </div>
        </>
      )}
      {action?.kind === 'partner' && <PartnerForm partner={action.partner} onClose={() => setAction(null)} onDone={done} />}
      {(action?.kind === 'capital' || action?.kind === 'withdraw') && <MoneyForm kind={action.kind} partner={action.partner} onClose={() => setAction(null)} onDone={done} />}
      {action?.kind === 'distribute' && data && <DistributeForm state={data} onClose={() => setAction(null)} onDone={done} />}
    </div>
  );
}

function PartnerForm({ partner, onClose, onDone }: { partner?: Partner; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(partner?.name ?? '');
  const [phone, setPhone] = useState(partner?.phone ?? '');
  const [share, setShare] = useState(String(partner?.sharePercent ?? ''));
  const [active, setActive] = useState(partner?.active ?? true);
  const { busy, run } = useAction();
  const save = async () => {
    const body = { name, phone, sharePercent: Number(share) || 0, ...(partner ? { active } : {}) };
    if (await run(() => api(partner ? `/accounting/partners/${partner.id}` : '/accounting/partners', { method: partner ? 'PATCH' : 'POST', body }), 'اتحفظ')) onDone();
  };
  return (
    <Modal
      title={partner ? 'بيانات الشريك' : 'شريك جديد'}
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
        <Field label="الاسم">
          <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="نسبة الأرباح %">
            <Input type="number" min={0} max={100} dir="ltr" value={share} onChange={(event) => setShare(event.target.value)} />
          </Field>
          <Field label="الموبايل">
            <Input dir="ltr" value={phone} onChange={(event) => setPhone(event.target.value)} />
          </Field>
        </div>
        {partner && (
          <label className="flex items-center gap-2 text-[14.5px]">
            <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} className="size-4" />
            شريك حالي يدخل في توزيع الأرباح
          </label>
        )}
      </div>
    </Modal>
  );
}

function MoneyForm({ kind, partner, onClose, onDone }: { kind: 'capital' | 'withdraw'; partner: Partner; onClose: () => void; onDone: () => void }) {
  const capital = kind === 'capital';
  const { accounts } = useAccounts();
  const { data: chart } = useSWR<ChartAccount[]>(capital ? '/accounting/chart' : null, fetcher);
  const [value, setValue] = useState('');
  const [target, setTarget] = useState('');
  const [date, setDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const { busy, run } = useAction();
  // Capital can arrive as cash, or as equipment and fittings.
  const places = capital ? (chart ?? []).filter((row) => row.group === 'ASSET' && row.manual && row.key !== 'SUSPENSE') : [];
  const save = async () => {
    const body = capital ? { amount: Number(value), into: target, date, note } : { amount: Number(value), accountId: target, date, note };
    if (await run(() => api(`/accounting/partners/${partner.id}/${capital ? 'capital' : 'withdraw'}`, { body }), capital ? 'اتسجّل رأس المال' : 'اتسجّلت المسحوبات')) onDone();
  };
  return (
    <Modal
      title={`${capital ? 'إضافة رأس مال' : 'مسحوبات'} — ${partner.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!(Number(value) > 0) || !target} onClick={save}>
            تسجيل
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="المبلغ">
            <Input type="number" min={0} dir="ltr" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} autoFocus />
          </Field>
          <Field label="التاريخ">
            <Input type="date" dir="ltr" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
        </div>
        <Field label={capital ? 'دخل في' : 'من حساب'} hint={capital ? undefined : 'المسحوبات تُخصم من الحساب الجاري للشريك.'}>
          <Select value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">اختر</option>
            {capital
              ? places.map((row) => (
                  <option key={row.key} value={row.key}>
                    {row.name}
                  </option>
                ))
              : accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                    {account.balance !== null ? ` — ${egp(account.balance)}` : ''}
                  </option>
                ))}
          </Select>
        </Field>
        <Field label="ملاحظة">
          <Input value={note} maxLength={160} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function DistributeForm({ state, onClose, onDone }: { state: State; onClose: () => void; onDone: () => void }) {
  const loss = state.undistributed < 0;
  const [value, setValue] = useState(String(Math.abs(state.undistributed)));
  const [date, setDate] = useState(todayIso);
  const { busy, run } = useAction();
  const total = Number(value) || 0;
  const active = state.partners.filter((partner) => partner.active);
  const sharesOk = Math.abs(state.shares - 100) < 0.01;
  const save = async () => (await run(() => api('/accounting/distributions', { body: { amount: loss ? -total : total, date } }), loss ? 'اتحمّلت الخسائر على الشركاء' : 'اتوزّعت الأرباح')) && onDone();
  return (
    <Modal
      title={loss ? 'تحميل الخسائر على الشركاء' : 'توزيع الأرباح'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!sharesOk || total <= 0 || total > Math.abs(state.undistributed) + 0.009} onClick={save}>
            {loss ? 'تحميل' : 'توزيع'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[14.5px] text-muted">
          {loss ? 'الخسائر غير المحمّلة' : 'الأرباح المتاحة للتوزيع'} <span className="num font-semibold text-ink">{egp(Math.abs(state.undistributed))}</span>. المبلغ يُضاف إلى الحساب الجاري لكل شريك، ويسحبه بعدها من «مسحوبات».
        </p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="المبلغ">
            <Input type="number" min={0} dir="ltr" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
          <Field label="التاريخ">
            <Input type="date" dir="ltr" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
        </div>
        {!sharesOk && <Badge tone="alert">مجموع نسب الشركاء {num(state.shares)}% ويجب أن يكون 100%</Badge>}
        <ul className="divide-y divide-line rounded-tag ring-1 ring-line">
          {active.map((partner) => (
            <li key={partner.id} className="flex items-center justify-between px-4 py-2.5 text-[14.5px]">
              <span>
                {partner.name} <span className="num text-muted">({num(partner.sharePercent)}%)</span>
              </span>
              <span className="num font-semibold">{egp(Math.round(total * partner.sharePercent) / 100)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
