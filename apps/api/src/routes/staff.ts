import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError, money, notFound } from '../lib/http.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { getSetting, setSetting } from '../lib/settings.js';

/** Staff records and their attendance, from the fingerprint device, its exported file, or by hand. */
export const staffRouter = Router();
staffRouter.use(['/employees', '/attendance'], requireAuth, requireCan('reports'));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const minutesOf = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

const employeeSchema = z.object({
  name: z.string().trim().min(2).max(60),
  phone: z.string().trim().max(20).optional(),
  jobTitle: z.string().trim().max(40).optional(),
  deviceCode: z.string().trim().max(12).optional(),
  salary: z.number().min(0).default(0),
  hiredAt: day.optional(),
  workStart: clock.default('10:00'),
  workEnd: clock.default('22:00'),
  dayOff: z.number().int().min(0).max(6).default(5),
});

const toData = (body: Partial<z.infer<typeof employeeSchema>>) => ({
  ...body,
  phone: body.phone === undefined ? undefined : body.phone || null,
  jobTitle: body.jobTitle === undefined ? undefined : body.jobTitle || null,
  deviceCode: body.deviceCode === undefined ? undefined : body.deviceCode || null,
  hiredAt: body.hiredAt === undefined ? undefined : new Date(`${body.hiredAt}T12:00:00`),
});

async function assertCodeFree(code: string | undefined, exceptId?: string) {
  if (!code) return;
  const taken = await prisma.employee.findFirst({ where: { deviceCode: code, NOT: exceptId ? { id: exceptId } : undefined } });
  if (taken) throw new HttpError(409, `رقم البصمة ${code} مسجّل للموظف ${taken.name}`);
}

staffRouter.get('/employees', async (_req, res) => {
  const employees = await prisma.employee.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'asc' }] });
  res.json(employees.map((employee) => ({ ...employee, salary: Number(employee.salary) })));
});

staffRouter.post('/employees', requireCan('treasury'), async (req, res) => {
  const body = employeeSchema.parse(req.body);
  await assertCodeFree(body.deviceCode);
  const employee = await prisma.employee.create({ data: toData(body) as never });
  await audit(prisma, req.user, 'employee.create', `موظف جديد: ${employee.name}`);
  res.status(201).json(employee);
});

staffRouter.patch('/employees/:id', requireCan('treasury'), async (req, res) => {
  const body = employeeSchema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
  const before = await prisma.employee.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw notFound('الموظف');
  await assertCodeFree(body.deviceCode, before.id);
  const employee = await prisma.employee.update({ where: { id: before.id }, data: toData(body) as never });
  if (body.salary !== undefined && body.salary !== Number(before.salary)) await audit(prisma, req.user, 'employee.salary', `مرتب ${employee.name} اتغيّر من ${Number(before.salary)} إلى ${body.salary} ج.م`);
  res.json(employee);
});

/* ---------- attendance ---------- */

interface DayRow {
  employeeId: string;
  date: string;
  in: Date | null;
  out: Date | null;
  hours: number;
  lateMinutes: number;
  status: 'PRESENT' | 'LATE' | 'ABSENT' | 'OFF' | 'INCOMPLETE' | 'PENDING';
  punches: { id: string; at: Date; source: string }[];
}

/** One row per employee per day in the period: arrival, leaving, hours, and how late. */
async function attendance(from: Date, to: Date, employeeId?: string) {
  const [employees, punches, settings] = await Promise.all([
    prisma.employee.findMany({ where: { active: true, id: employeeId }, orderBy: { createdAt: 'asc' } }),
    prisma.attendancePunch.findMany({ where: { at: { gte: from, lt: to }, employeeId }, orderBy: { at: 'asc' } }),
    getSetting('attendance'),
  ]);
  const byDay = new Map<string, typeof punches>();
  for (const punch of punches) {
    const key = `${punch.employeeId}:${dayKey(punch.at)}`;
    byDay.set(key, [...(byDay.get(key) ?? []), punch]);
  }
  const today = dayKey(new Date());
  const rows: DayRow[] = [];
  for (let cursor = new Date(from); cursor < to; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)) {
    const date = dayKey(cursor);
    if (date > today) break;
    for (const employee of employees) {
      if (employee.hiredAt && dayKey(employee.hiredAt) > date) continue;
      const found = byDay.get(`${employee.id}:${date}`) ?? [];
      const first = found[0]?.at ?? null;
      const last = found.length > 1 ? found[found.length - 1].at : null;
      const late = first ? Math.max(0, first.getHours() * 60 + first.getMinutes() - minutesOf(employee.workStart) - settings.graceMinutes) : 0;
      const off = cursor.getDay() === employee.dayOff;
      rows.push({
        employeeId: employee.id,
        date,
        in: first,
        out: last,
        hours: first && last ? Math.round(((last.getTime() - first.getTime()) / 3_600_000) * 10) / 10 : 0,
        lateMinutes: late,
        // Today is still in progress: no arrival yet is not an absence, and no leaving time is not a gap.
        status: !first ? (off ? 'OFF' : date === today ? 'PENDING' : 'ABSENT') : !last && date !== today ? 'INCOMPLETE' : late > 0 ? 'LATE' : 'PRESENT',
        punches: found.map((punch) => ({ id: punch.id, at: punch.at, source: punch.source })),
      });
    }
  }
  return { employees, rows, settings };
}

const range = z.object({ from: day, to: day, employeeId: z.string().optional() });
const bounds = (from: string, to: string) => [new Date(`${from}T00:00:00`), new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000)] as const;

staffRouter.get('/attendance', async (req, res) => {
  const query = range.parse(req.query);
  const [from, to] = bounds(query.from, query.to);
  const { employees, rows, settings } = await attendance(from, to, query.employeeId);
  res.json({ employees: employees.map((employee) => ({ id: employee.id, name: employee.name, jobTitle: employee.jobTitle, workStart: employee.workStart, workEnd: employee.workEnd })), rows: rows.reverse(), settings });
});

/** The month for each employee: days worked, absences, lateness, and what the salary comes to. */
staffRouter.get('/attendance/summary', async (req, res) => {
  const { month } = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query);
  const from = new Date(`${month}-01T00:00:00`);
  const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
  const { employees, rows } = await attendance(from, to);
  res.json(
    employees.map((employee) => {
      const mine = rows.filter((row) => row.employeeId === employee.id);
      const absent = mine.filter((row) => row.status === 'ABSENT').length;
      const salary = Number(employee.salary);
      const deduction = money((salary / 30) * absent);
      return {
        id: employee.id,
        name: employee.name,
        jobTitle: employee.jobTitle,
        salary,
        present: mine.filter((row) => row.in).length,
        absent,
        lateDays: mine.filter((row) => row.lateMinutes > 0).length,
        lateMinutes: mine.reduce((sum, row) => sum + row.lateMinutes, 0),
        hours: Math.round(mine.reduce((sum, row) => sum + row.hours, 0) * 10) / 10,
        deduction,
        net: money(salary - deduction),
      };
    }),
  );
});

/** A time entered by hand, for a day the device missed. */
staffRouter.post('/attendance/punch', requireCan('treasury'), async (req, res) => {
  const body = z.object({ employeeId: z.string(), date: day, time: clock, note: z.string().trim().max(120).optional() }).parse(req.body);
  const employee = await prisma.employee.findUnique({ where: { id: body.employeeId } });
  if (!employee) throw notFound('الموظف');
  const at = new Date(`${body.date}T${body.time}:00`);
  if (at > new Date()) throw new HttpError(400, 'الوقت ده لسه ماجاش');
  const punch = await prisma.attendancePunch.upsert({ where: { employeeId_at: { employeeId: employee.id, at } }, update: {}, create: { employeeId: employee.id, at, source: 'MANUAL', note: body.note || null } });
  await audit(prisma, req.user, 'attendance.manual', `تسجيل حضور يدوي لـ${employee.name} يوم ${body.date} الساعة ${body.time}`);
  res.status(201).json(punch);
});

staffRouter.delete('/attendance/punch/:id', requireCan('treasury'), async (req, res) => {
  const punch = await prisma.attendancePunch.findUnique({ where: { id: String(req.params.id) }, include: { employee: true } });
  if (!punch) throw notFound('التسجيل');
  await prisma.attendancePunch.delete({ where: { id: punch.id } });
  await audit(prisma, req.user, 'attendance.delete', `حذف تسجيل حضور لـ${punch.employee.name} (${punch.at.toISOString()})`);
  res.status(204).end();
});

/**
 * Lines as fingerprint devices write them: the person's number, then date and time, separated by tabs
 * or spaces. Both the pushed records and the exported `attlog.dat` file look like this.
 */
export async function savePunches(text: string, source: 'DEVICE' | 'FILE') {
  const byCode = new Map((await prisma.employee.findMany({ where: { deviceCode: { not: null } } })).map((employee) => [employee.deviceCode!, employee.id]));
  const rows: { employeeId: string; at: Date; source: string }[] = [];
  const unknown = new Set<string>();
  let lines = 0;
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^(\S+)\s+(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
    if (!match) continue;
    lines++;
    const employeeId = byCode.get(match[1]);
    const at = new Date(`${match[2]}T${match[3]}`);
    if (!employeeId) unknown.add(match[1]);
    else if (!Number.isNaN(at.getTime())) rows.push({ employeeId, at, source });
  }
  const saved = rows.length ? (await prisma.attendancePunch.createMany({ data: rows, skipDuplicates: true })).count : 0;
  return { lines, saved, repeated: rows.length - saved, unknown: [...unknown] };
}

staffRouter.post('/attendance/import', requireCan('treasury'), async (req, res) => {
  const { text } = z.object({ text: z.string().min(1).max(1_500_000) }).parse(req.body);
  const result = await savePunches(text, 'FILE');
  if (result.lines === 0) throw new HttpError(400, 'الملف مفيهوش تسجيلات بصمة بالشكل المعروف (رقم الموظف ثم التاريخ والوقت)');
  await audit(prisma, req.user, 'attendance.import', `استيراد ملف بصمة: ${result.saved} تسجيل جديد`);
  res.json(result);
});

staffRouter.put('/attendance/settings', requireCan('treasury'), async (req, res) => {
  const body = z.object({ deviceSerials: z.array(z.string().trim().min(3).max(40)).max(10), graceMinutes: z.number().int().min(0).max(120) }).parse(req.body);
  await setSetting('attendance', body);
  res.json(body);
});

/**
 * What a ZKTeco-style device calls when it is set to push to a server (ADMS / «iclock»).
 * It only talks to us if its serial number was entered in the attendance settings.
 */
export const deviceRouter = Router();

deviceRouter.use(async (req, res, next) => {
  const serial = String(req.query.SN ?? '');
  const { deviceSerials } = await getSetting('attendance');
  if (!serial || !deviceSerials.includes(serial)) {
    res.status(403).type('text/plain').send('UNKNOWN DEVICE');
    return;
  }
  next();
});

deviceRouter.get('/cdata', (req, res) => {
  // The handshake: tell the device to send new records as they happen.
  res.type('text/plain').send(`GET OPTION FROM: ${req.query.SN}\nATTLOGStamp=0\nErrorDelay=60\nDelay=30\nTransTimes=00:00;14:00\nTransInterval=1\nTransFlag=1000000000\nRealtime=1\nEncrypt=0\n`);
});

deviceRouter.post('/cdata', async (req, res) => {
  if (String(req.query.table ?? '') !== 'ATTLOG') {
    res.type('text/plain').send('OK');
    return;
  }
  const result = await savePunches(typeof req.body === 'string' ? req.body : '', 'DEVICE');
  res.type('text/plain').send(`OK: ${result.lines}`);
});

deviceRouter.get('/getrequest', (_req, res) => {
  res.type('text/plain').send('OK');
});

deviceRouter.post('/devicecmd', (_req, res) => {
  res.type('text/plain').send('OK');
});
