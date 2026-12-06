'use client';

import { useRef, useState } from 'react';
import useSWR from 'swr';
import { FileUp, Fingerprint, Plus, Trash2 } from 'lucide-react';
import { api, fetcher } from '@/lib/api';
import { daysAgoIso, num, todayIso, weekday } from '@/lib/format';
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, PanelHeader, Select, cx, useAction, useToast } from '@/components/ui';
import { ShareBar } from '@/components/books';
import { useCan } from '@/components/shell';

type Status = 'PRESENT' | 'LATE' | 'ABSENT' | 'OFF' | 'INCOMPLETE' | 'PENDING';

interface Row {
  employeeId: string;
  date: string;
  in: string | null;
  out: string | null;
  hours: number;
  lateMinutes: number;
  status: Status;
  punches: { id: string; at: string; source: string }[];
}

interface Attendance {
  employees: { id: string; name: string; jobTitle: string | null; workStart: string; workEnd: string }[];
  rows: Row[];
  settings: { deviceSerials: string[]; graceMinutes: number };
}

const statuses: Record<Status, [label: string, tone: 'ok' | 'warn' | 'alert' | 'neutral' | 'denim']> = {
  PRESENT: ['حاضر', 'ok'],
  LATE: ['متأخر', 'warn'],
  ABSENT: ['غائب', 'alert'],
  OFF: ['إجازة', 'neutral'],
  INCOMPLETE: ['بدون انصراف', 'warn'],
  PENDING: ['لم يحضر بعد', 'neutral'],
};
const sources: Record<string, string> = { DEVICE: 'الجهاز', FILE: 'ملف', MANUAL: 'يدوي' };
const time = (iso: string | null) => (iso ? new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '—');
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function AttendancePage() {
  const [from, setFrom] = useState(() => daysAgoIso(6));
  const [to, setTo] = useState(todayIso);
  const [employeeId, setEmployeeId] = useState('');
  const { data, mutate } = useSWR<Attendance>(`/attendance?from=${from}&to=${to}${employeeId ? `&employeeId=${employeeId}` : ''}`, fetcher, { keepPreviousData: true, refreshInterval: 60_000 });
  const [dialog, setDialog] = useState<'punch' | 'device' | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const canEdit = useCan('treasury');
  const { run } = useAction();
  const notify = useToast();
  const names = new Map(data?.employees.map((employee) => [employee.id, employee]));
  const count = (status: Status) => data?.rows.filter((row) => row.status === status).length ?? 0;

  async function importFile(file: File) {
    const text = await file.text();
    const result = await run(() => api<{ saved: number; repeated: number; unknown: string[] }>('/attendance/import', { body: { text } }));
    if (!result) return;
    notify(`${num(result.saved)} تسجيل جديد${result.repeated ? ` · ${num(result.repeated)} مكرر` : ''}${result.unknown.length ? ` · أرقام غير معرّفة: ${result.unknown.join('، ')}` : ''}`, result.unknown.length ? 'error' : 'ok');
    mutate();
  }

  return (
    <div className="mx-auto max-w-7xl px-4 pb-6 lg:px-0">
      <PageHeader
        title="الحضور والبصمة"
        description="أول بصمة في اليوم حضور وآخر بصمة انصراف. التسجيلات تصل من جهاز البصمة مباشرة، أو من ملفه، أو تُدخَل يدويًا."
        actions={
          canEdit && (
            <>
              <Button onClick={() => setDialog('device')}>
                <Fingerprint className="size-4" aria-hidden />
                جهاز البصمة
              </Button>
              <Button onClick={() => picker.current?.click()}>
                <FileUp className="size-4" aria-hidden />
                استيراد ملف البصمة
              </Button>
              <Button variant="primary" onClick={() => setDialog('punch')}>
                <Plus className="size-4" aria-hidden />
                تسجيل يدوي
              </Button>
              <input ref={picker} type="file" accept=".dat,.txt,.csv,text/plain" hidden onChange={(event) => (event.target.files?.[0] && importFile(event.target.files[0]), (event.target.value = ''))} />
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-40">
          <Field label="من">
            <Input type="date" dir="ltr" max={to} value={from} onChange={(event) => event.target.value && setFrom(event.target.value)} />
          </Field>
        </div>
        <div className="w-40">
          <Field label="إلى">
            <Input type="date" dir="ltr" min={from} max={todayIso()} value={to} onChange={(event) => event.target.value && setTo(event.target.value)} />
          </Field>
        </div>
        <div className="w-56">
          <Field label="الموظف">
            <Select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
              <option value="">كل الموظفين</option>
              {data?.employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      {!data ? (
        <Loading />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Panel className="flex flex-col lg:max-h-[calc(100dvh-18.2rem)] lg:min-h-64">
            <PanelHeader title="سجل الأيام" hint={`${num(data.rows.length)} يوم عمل`} />
            {data.rows.length === 0 ? (
              <Empty title="لا يوجد موظفون أو تسجيلات في الفترة" hint="أضف الموظفين من صفحة «الموظفون» وسجّل لكل منهم رقمه على جهاز البصمة." />
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
                {data.rows.map((row) => {
                  const [label, tone] = statuses[row.status];
                  return (
                    <li key={`${row.employeeId}-${row.date}`}>
                      <button type="button" onClick={() => setOpen(row)} className="flex w-full flex-wrap items-center gap-x-5 gap-y-1 px-6 py-3 text-start hover:bg-hover">
                        <span className="w-28 shrink-0 text-[13.5px] text-muted">
                          {weekday(row.date)} <span className="num">{row.date.slice(5)}</span>
                        </span>
                        <span className="min-w-36 flex-1 text-[15px] font-semibold">{names.get(row.employeeId)?.name}</span>
                        <span className="num w-20 text-[14px]">{time(row.in)}</span>
                        <span className="num w-20 text-[14px]">{time(row.out)}</span>
                        <span className="num w-16 text-[14px] text-muted">{row.hours ? `${num(row.hours)} س` : ''}</span>
                        <span className="w-32">
                          <Badge tone={tone}>
                            {label}
                            {row.lateMinutes > 0 && <span className="num"> {num(row.lateMinutes)} د</span>}
                          </Badge>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
          <div className="space-y-4">
            <Panel>
              <PanelHeader title="ملخص الفترة" />
              <div className="px-6 pb-5">
                {data.rows.some((row) => row.status !== 'OFF' && row.status !== 'PENDING') ? (
                  <ShareBar
                    parts={[
                      { label: 'حاضر في موعده', value: count('PRESENT') },
                      { label: 'متأخر', value: count('LATE') },
                      { label: 'بدون انصراف', value: count('INCOMPLETE') },
                      { label: 'غائب', value: count('ABSENT') },
                    ]}
                  />
                ) : (
                  <p className="text-[14px] text-muted">لا توجد تسجيلات بعد.</p>
                )}
              </div>
            </Panel>
            <Panel>
              <PanelHeader title="جهاز البصمة" />
              <div className="space-y-2 px-6 pb-5 text-[14px]">
                {data.settings.deviceSerials.length ? (
                  data.settings.deviceSerials.map((serial) => (
                    <p key={serial} className="flex items-center gap-2">
                      <Fingerprint className={cx('size-4 text-denim')} aria-hidden />
                      <span className="num" dir="ltr">
                        {serial}
                      </span>
                    </p>
                  ))
                ) : (
                  <p className="text-muted">لم يُربَط جهاز. يمكن استيراد ملف الجهاز أو التسجيل اليدوي.</p>
                )}
                <p className="text-[13px] text-muted">
                  مهلة التأخير <span className="num">{num(data.settings.graceMinutes)}</span> دقيقة
                </p>
              </div>
            </Panel>
          </div>
        </div>
      )}
      {dialog === 'punch' && data && <PunchForm employees={data.employees} onClose={() => setDialog(null)} onDone={() => (setDialog(null), mutate())} />}
      {dialog === 'device' && data && <DeviceForm settings={data.settings} onClose={() => setDialog(null)} onDone={() => (setDialog(null), mutate())} />}
      {open && (
        <Modal title={`${names.get(open.employeeId)?.name ?? ''} — ${open.date}`} onClose={() => setOpen(null)}>
          {open.punches.length === 0 ? (
            <p className="text-[14.5px] text-muted">لا توجد بصمات في هذا اليوم.</p>
          ) : (
            <ul className="divide-y divide-line">
              {open.punches.map((punch) => (
                <li key={punch.id} className="flex items-center gap-3 py-2.5 text-[14.5px]">
                  <span className="num w-24 font-semibold">{time(punch.at)}</span>
                  <Badge>{sources[punch.source] ?? punch.source}</Badge>
                  {canEdit && (
                    <button
                      type="button"
                      aria-label="حذف التسجيل"
                      onClick={async () => (await run(() => api(`/attendance/punch/${punch.id}`, { method: 'DELETE' }).then(() => true), 'اتحذف التسجيل')) && (setOpen(null), mutate())}
                      className="ms-auto grid size-9 place-items-center rounded-tag text-muted hover:bg-selvedge-soft hover:text-selvedge"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}

function PunchForm({ employees, onClose, onDone }: { employees: Attendance['employees']; onClose: () => void; onDone: () => void }) {
  const [employeeId, setEmployeeId] = useState(employees[0]?.id ?? '');
  const [date, setDate] = useState(todayIso);
  const [at, setAt] = useState('10:00');
  const [note, setNote] = useState('');
  const { busy, run } = useAction();
  const save = async () => (await run(() => api('/attendance/punch', { body: { employeeId, date, time: at, note: note || undefined } }), 'اتسجّل')) && onDone();
  return (
    <Modal
      title="تسجيل حضور أو انصراف يدوي"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} disabled={!employeeId} onClick={save}>
            تسجيل
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="الموظف">
          <Select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="اليوم">
            <Input type="date" dir="ltr" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label="الوقت">
            <Input type="time" dir="ltr" value={at} onChange={(event) => setAt(event.target.value)} />
          </Field>
        </div>
        <Field label="السبب">
          <Input value={note} maxLength={120} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function DeviceForm({ settings, onClose, onDone }: { settings: Attendance['settings']; onClose: () => void; onDone: () => void }) {
  const [serials, setSerials] = useState(settings.deviceSerials.join('\n'));
  const [grace, setGrace] = useState(String(settings.graceMinutes));
  const { busy, run } = useAction();
  const save = async () => {
    const body = { deviceSerials: serials.split(/\s+/).filter(Boolean), graceMinutes: Number(grace) || 0 };
    if (await run(() => api('/attendance/settings', { method: 'PUT', body }), 'اتحفظ')) onDone();
  };
  return (
    <Modal
      title="ربط جهاز البصمة"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>إلغاء</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[14.5px] leading-relaxed text-muted">
          للأجهزة التي ترسل إلى سيرفر (ZKTeco وما يماثلها، خاصية ADMS أو Cloud Server): اكتب في إعدادات الشبكة على الجهاز عنوان هذا السيرفر، ثم سجّل هنا الرقم التسلسلي للجهاز. الجهاز الذي لم يُسجَّل رقمه يُرفَض.
        </p>
        <Field label="عنوان السيرفر على الجهاز">
          <Input readOnly dir="ltr" value={API_URL} onFocus={(event) => event.target.select()} />
        </Field>
        <Field label="الأرقام التسلسلية للأجهزة" hint="رقم في كل سطر، كما يظهر في معلومات الجهاز (Serial Number).">
          <textarea dir="ltr" rows={3} value={serials} onChange={(event) => setSerials(event.target.value)} className="w-full rounded-tag border border-line-strong bg-surface px-3 py-2 text-[14.5px] focus:border-denim focus:outline-none" />
        </Field>
        <Field label="مهلة التأخير بالدقائق">
          <Input type="number" min={0} max={120} dir="ltr" value={grace} onChange={(event) => setGrace(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
