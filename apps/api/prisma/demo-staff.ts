import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const STAFF = [
  { name: 'محمود السيد', jobTitle: 'بائع', deviceCode: '1', salary: 6500, late: [3, 9] },
  { name: 'كريم عادل', jobTitle: 'بائع', deviceCode: '2', salary: 6000, late: [5], absent: [11] },
  { name: 'منة حسن', jobTitle: 'كاشير', deviceCode: '3', salary: 7000 },
  { name: 'عم صلاح', jobTitle: 'أمين مخزن', deviceCode: '4', salary: 5500, absent: [4, 12] },
];

/** Demo staff with three weeks of fingerprint records. Does nothing when staff already exist. */
export async function addDemoStaff(prisma: PrismaClient) {
  if ((await prisma.employee.count()) > 0) return 0;
  const today = new Date();
  for (const person of STAFF) {
    const { late = [], absent = [], ...data } = person as (typeof STAFF)[number] & { late?: number[]; absent?: number[] };
    const employee = await prisma.employee.create({ data: { ...data, hiredAt: new Date(today.getFullYear(), today.getMonth() - 8, 1) } });
    const punches: { employeeId: string; at: Date; source: string }[] = [];
    for (let back = 21; back >= 1; back--) {
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
      if (day.getDay() === employee.dayOff || absent.includes(back)) continue;
      const minute = late.includes(back) ? 35 + back : (back * 7) % 9;
      punches.push({ employeeId: employee.id, at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), late.includes(back) ? 10 : 9, late.includes(back) ? minute : 50 + minute), source: 'DEVICE' });
      punches.push({ employeeId: employee.id, at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 22, (back * 3) % 15), source: 'DEVICE' });
    }
    await prisma.attendancePunch.createMany({ data: punches, skipDuplicates: true });
  }
  return STAFF.length;
}

// Run on its own (`npx tsx prisma/demo-staff.ts`) to add the demo staff without reseeding.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  addDemoStaff(prisma)
    .then((count) => console.log(`demo staff added: ${count}`))
    .finally(() => prisma.$disconnect());
}
