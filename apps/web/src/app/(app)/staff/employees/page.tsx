'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Banknote, CalendarCheck, Clock, Fingerprint, Plus, Users } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { egp, num, todayIso } from '@/lib/format';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, PanelHeader, Select, StatCard, StatGrid, cx, useAction } from '@/components/ui';
import { SourceSelect, sourceOf } from '@/components/accounts';
import { useCan } from '@/components/shell';

interface Employee {
  id: string;
  name: string;
  phone: string | null;
  jobTitle: string | null;
  deviceCode: string | null;
  salary: number;
  hiredAt: string | null;
  workStart: string;
  workEnd: string;
  dayOff: number;
  active: boolean;
}

interface Summary {
  id: string;
  salary: number;
  present: number;
  absent: number;
  lateDays: number;
  lateMinutes: number;
  hours: number;
  deduction: number;
  net: number;
}

const weekdays = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const monthLabel = (month: string) => new Intl.DateTimeFormat('ar-EG', { month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00`));

export default function EmployeesPage() {
  const [month, setMonth] = useState(() => todayIso().slice(0, 7));
  const { data: employees, mutate } = useSWR<Employee[]>('/employees', fetcher);
  const { data: summary } = useSWR<Summary[]>(`/attendance/summary?month=${month}`, fetcher, { keepPreviousData: true });
  const [editing, setEditing] = useState<Employee | 'new' | null>(null);
  const [paying, setPaying] = useState<{ employee: Employee; row: Summary } | null>(null);
  const canEdit = useCan('treasury');
  const active = employees?.filter((employee) => employee.active) ?? [];
  const of = (id: string) => summary?.find((row) => row.id === id);

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="الموظفون"
        description="بيانات كل موظف ومرتبه ورقمه على جهاز البصمة، وحضوره خلال الشهر وما يستحقه."
        actions={
          <>
            <Input type="month" dir="ltr" value={month} max={todayIso().slice(0, 7)} onChange={(event) => event.target.value && setMonth(event.target.value)} className="w-44" aria-label="الشهر" />
            {canEdit && (
              <Button variant="primary" onClick={() => setEditing('new')}>
                <Plus className="size-4" aria-hidden />
                موظف جديد
              </Button>
            )}
          </>
        }
      />
      {!employees ? (
        <Loading />
      ) : (
        <>
          <StatGrid>
            <StatCard icon={Users} accent label="الموظفون" value={num(active.length)} />
            <StatCard icon={Banknote} label="إجمالي المرتبات" value={egp(active.reduce((sum, employee) => sum + employee.salary, 0))} footer="في الشهر" />
            <StatCard icon={CalendarCheck} label="أيام الغياب" value={num(summary?.reduce((sum, row) => sum + row.absent, 0) ?? 0)} footer={monthLabel(month)} tone={summary?.some((row) => row.absent > 0) ? 'warn' : undefined} />
            <StatCard icon={Clock} label="دقائق التأخير" value={num(summary?.reduce((sum, row) => sum + row.lateMinutes, 0) ?? 0)} footer={monthLabel(month)} />
          </StatGrid>
          <Panel className="flex flex-col lg:max-h-[calc(100dvh-21.5rem)] lg:min-h-64">
            <PanelHeader title={`حضور ومرتبات ${monthLabel(month)}`} hint="خصم الغياب: المرتب ÷ 30 عن كل يوم" />
            {employees.length === 0 ? (
              <Empty title="لم يُسجَّل موظفون" hint="أضف الموظفين ورقم كل منهم على جهاز البصمة." />
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
                {employees.map((employee) => {
                  const row = of(employee.id);
                  return (
                    <li key={employee.id} className={cx('flex flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3.5', !employee.active && 'opacity-55')}>
                      <button type="button" disabled={!canEdit} onClick={() => setEditing(employee)} className="min-w-44 flex-1 text-start">
                        <span className="block text-[15px] font-semibold">{employee.name}</span>
                        <span className="text-[13px] text-muted">
                          {employee.jobTitle ?? 'بدون وظيفة'} · <span className="num">{employee.workStart}</span> – <span className="num">{employee.workEnd}</span> · إجازة {weekdays[employee.dayOff]}
                        </span>
                      </button>
                      {employee.deviceCode ? (
                        <Badge tone="denim">
                          <Fingerprint className="size-3.5" aria-hidden /> بصمة <span className="num">{employee.deviceCode}</span>
                        </Badge>
                      ) : (
                        <Badge tone="warn">بدون رقم بصمة</Badge>
                      )}
                      {row && (
                        <dl className="flex gap-5 text-[14px]">
                          {(
                            [
                              ['حضور', num(row.present), false],
                              ['غياب', num(row.absent), row.absent > 0],
                              ['تأخير', `${num(row.lateMinutes)} د`, row.lateMinutes > 0],
                              ['المرتب', num(row.salary), false],
                              ['المستحق', num(row.net), false],
                            ] as const
                          ).map(([label, value, alert]) => (
                            <div key={label} className="w-16">
                              <dt className="text-[13px] text-muted">{label}</dt>
                              <dd className={cx('num font-semibold', alert && 'text-selvedge')}>{value}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      {canEdit && row && employee.active && (
                        <Button size="sm" disabled={row.net <= 0} onClick={() => setPaying({ employee, row })}>
                          صرف المرتب
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </>
      )}
      {editing && <EmployeeForm employee={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={() => (setEditing(null), mutate())} />}
      {paying && <PayForm employee={paying.employee} row={paying.row} month={monthLabel(month)} onClose={() => setPaying(null)} />}
    </div>
  );
}

function EmployeeForm({ employee, onClose, onDone }: { employee?: Employee; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({
    name: employee?.name ?? '',
    phone: employee?.phone ?? '',
    jobTitle: employee?.jobTitle ?? '',
    deviceCode: employee?.deviceCode ?? '',
    salary: String(employee?.salary ?? ''),
    hiredAt: employee?.hiredAt?.slice(0, 10) ?? '',
    workStart: employee?.workStart ?? '10:00',
    workEnd: employee?.workEnd ?? '22:00',
    dayOff: employee?.dayOff ?? 5,
    active: employee?.active ?? true,
  });
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const { busy, run } = useAction();
  const save = async () => {
    const { active, hiredAt, salary, ...rest } = form;
    const body = { ...rest, salary: Number(salary) || 0, ...(hiredAt ? { hiredAt } : {}), ...(employee ? { active } : {}) };
    if (await run(() => api(employee ? `/employees/${employee.id}` : '/employees', { method: employee ? 'PATCH' : 'POST', body }), 'اتحفظ')) onDone();
  };
  return (
    <Modal
      wide
      title={employee ? 'بيانات الموظف' : 'موظف جديد'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={form.name.trim().length < 2} onClick={save}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="الاسم">
          <Input value={form.name} onChange={(event) => set({ name: event.target.value })} autoFocus />
        </Field>
        <Field label="الوظيفة">
          <Input value={form.jobTitle} onChange={(event) => set({ jobTitle: event.target.value })} />
        </Field>
        <Field label="الموبايل">
          <Input dir="ltr" value={form.phone} onChange={(event) => set({ phone: event.target.value })} />
        </Field>
        <Field label="المرتب الشهري">
          <Input type="number" min={0} dir="ltr" value={form.salary} onChange={(event) => set({ salary: event.target.value })} />
        </Field>
        <Field label="رقم الموظف على جهاز البصمة" hint="الرقم المسجَّل به على الجهاز نفسه.">
          <Input dir="ltr" value={form.deviceCode} onChange={(event) => set({ deviceCode: event.target.value })} />
        </Field>
        <Field label="تاريخ التعيين">
          <Input type="date" dir="ltr" value={form.hiredAt} max={todayIso()} onChange={(event) => set({ hiredAt: event.target.value })} />
        </Field>
        <Field label="بداية العمل">
          <Input type="time" dir="ltr" value={form.workStart} onChange={(event) => set({ workStart: event.target.value })} />
        </Field>
        <Field label="نهاية العمل">
          <Input type="time" dir="ltr" value={form.workEnd} onChange={(event) => set({ workEnd: event.target.value })} />
        </Field>
        <Field label="الإجازة الأسبوعية">
          <Select value={form.dayOff} onChange={(event) => set({ dayOff: Number(event.target.value) })}>
            {weekdays.map((name, index) => (
              <option key={name} value={index}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {employee && (
        <label className="mt-4 flex items-center gap-2 text-[14.5px]">
          <input type="checkbox" checked={form.active} onChange={(event) => set({ active: event.target.checked })} className="size-4" />
          موظف حالي
        </label>
      )}
    </Modal>
  );
}

/** Paying a salary is an expense under «مرتبات», taken from the chosen safe or the open till. */
function PayForm({ employee, row, month, onClose }: { employee: Employee; row: Summary; month: string; onClose: () => void }) {
  const [value, setValue] = useState(String(row.net));
  const [source, setSource] = useState('');
  const { busy, run } = useAction();
  const save = async () => {
    const amount = Number(value);
    const from = sourceOf(source);
    const done = await run(async () => {
      await api('/expenses', { body: { category: 'مرتبات', amount, note: `مرتب ${employee.name} — ${month}`, accountId: from.accountId } });
      if (from.fromDrawer) await api('/shifts/current/cash', { body: { direction: 'OUT', amount, reason: `مرتب ${employee.name} — ${month}` } });
      return true;
    }, 'اتسجّل صرف المرتب في المصروفات');
    if (done) onClose();
  };
  return (
    <Modal
      title={`صرف مرتب ${employee.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!(Number(value) > 0)} onClick={save}>
            صرف
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[14.5px] text-muted">
          المرتب <span className="num font-semibold text-ink">{egp(row.salary)}</span>
          {row.deduction > 0 && (
            <>
              {' '}
              ناقص خصم <span className="num">{num(row.absent)}</span> يوم غياب <span className="num font-semibold text-selvedge">{egp(row.deduction)}</span>
            </>
          )}
          . يُسجَّل في المصروفات تحت بند «مرتبات» عن {month}.
        </p>
        <Field label="المبلغ المصروف">
          <Input type="number" min={0} dir="ltr" value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
        <Field label="من">
          <SourceSelect value={source} onChange={setSource} />
        </Field>
      </div>
    </Modal>
  );
}
