import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

/**
 * Demo loyalty data: turns the programme on and gives every customer the points their past invoices would have earned,
 * with a few of them spending some. Does nothing once any points movement exists.
 */
export async function addDemoLoyalty(prisma: PrismaClient) {
  if ((await prisma.pointsEntry.count()) > 0) return 0;
  const stored = await prisma.setting.findUnique({ where: { key: 'loyalty' } });
  const loyalty = { spendPerPoint: 100, ...((stored?.value as object) ?? {}), enabled: true } as { spendPerPoint: number };
  await prisma.setting.upsert({ where: { key: 'loyalty' }, create: { key: 'loyalty', value: loyalty }, update: { value: loyalty } });

  const customers = await prisma.customer.findMany({ include: { sales: { orderBy: { createdAt: 'asc' }, select: { id: true, seq: true, total: true, createdAt: true } } } });
  let made = 0;
  for (const [index, customer] of customers.entries()) {
    let balance = 0;
    let lifetime = 0;
    const rows: { customerId: string; points: number; balance: number; kind: 'EARN' | 'REDEEM' | 'BONUS'; saleId?: string; note: string; createdAt: Date }[] = [];
    // Customers without shop invoices still get a little history so the screens have something to show.
    const sales = customer.sales.length
      ? customer.sales.map((sale) => ({ id: sale.id as string | undefined, seq: sale.seq, total: Number(sale.total), createdAt: sale.createdAt }))
      : Array.from({ length: 2 + (index % 4) }, (_, at) => ({ id: undefined, seq: 0, total: 900 + ((index * 37 + at * 113) % 14) * 450, createdAt: new Date(Date.now() - (150 - at * 31 - index * 3) * 86_400_000) }));
    for (const [at, sale] of sales.entries()) {
      const earned = Math.floor(sale.total / loyalty.spendPerPoint);
      if (earned <= 0) continue;
      balance += earned;
      lifetime += earned;
      rows.push({ customerId: customer.id, points: earned, balance, kind: 'EARN', saleId: sale.id, note: sale.seq ? `فاتورة رقم ${sale.seq}` : 'مشتريات سابقة', createdAt: sale.createdAt });
      if (index % 3 === 0 && at === sales.length - 1 && balance >= 40) {
        const spent = Math.floor(balance / 2);
        balance -= spent;
        rows.push({ customerId: customer.id, points: -spent, balance, kind: 'REDEEM', note: 'خصم بالنقاط', createdAt: new Date(sale.createdAt.getTime() + 60_000) });
      }
    }
    if (rows.length === 0) continue;
    await prisma.pointsEntry.createMany({ data: rows });
    await prisma.customer.update({ where: { id: customer.id }, data: { points: balance, lifetimePoints: lifetime } });
    made += rows.length;
  }
  return made;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  addDemoLoyalty(prisma)
    .then((count) => console.log(`${count} points movements`))
    .finally(() => prisma.$disconnect());
}
