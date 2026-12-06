import { prisma, type Tx } from '../db.js';
import { money } from './http.js';

type Client = Tx | typeof prisma;

export interface StatementRow {
  date: Date;
  kind: string;
  label: string;
  /** Raises what is owed. */
  debit: number;
  /** Lowers what is owed. */
  credit: number;
  balance: number;
}

export interface Statement {
  opening: number;
  rows: StatementRow[];
  closing: number;
  totals: { debit: number; credit: number };
}

type Movement = Omit<StatementRow, 'balance'>;

/** Put dated movements in order and carry the balance through them; what came before `from` becomes the opening balance. */
function build(openingBalance: number, movements: Movement[], from?: Date, to?: Date): Statement {
  movements.sort((a, b) => a.date.getTime() - b.date.getTime());
  let balance = openingBalance;
  let opening = openingBalance;
  const rows: StatementRow[] = [];
  const totals = { debit: 0, credit: 0 };
  for (const movement of movements) {
    if (to && movement.date >= to) continue;
    balance = money(balance + movement.debit - movement.credit);
    if (from && movement.date < from) {
      opening = balance;
      continue;
    }
    totals.debit = money(totals.debit + movement.debit);
    totals.credit = money(totals.credit + movement.credit);
    rows.push({ ...movement, balance });
  }
  return { opening: money(opening), rows, closing: rows.length ? rows[rows.length - 1].balance : money(opening), totals };
}

const purchaseNumber = (seq: number) => `P-${String(seq).padStart(4, '0')}`;
const saleNumber = (seq: number) => `F-${String(seq).padStart(5, '0')}`;

/** Everything between the shop and one supplier. A positive balance is what the shop owes. */
export async function supplierStatement(client: Client, supplierId: string, from?: Date, to?: Date) {
  const supplier = await client.supplier.findUniqueOrThrow({
    where: { id: supplierId },
    include: { purchases: { include: { returns: true } }, payments: true },
  });
  const movements: Movement[] = [];
  for (const purchase of supplier.purchases) {
    const number = purchaseNumber(purchase.seq);
    const label = purchase.invoiceNo ? `فاتورة شراء ${number} (فاتورة المورد ${purchase.invoiceNo})` : `فاتورة شراء ${number}`;
    movements.push({ date: purchase.createdAt, kind: 'PURCHASE', label, debit: Number(purchase.total), credit: 0 });
    if (Number(purchase.paid) > 0) {
      movements.push({ date: new Date(purchase.createdAt.getTime() + 1), kind: 'PAID_WITH_INVOICE', label: `مدفوع مع الفاتورة ${number}`, debit: 0, credit: Number(purchase.paid) });
    }
    let dated = 0;
    for (const entry of purchase.returns) {
      dated += Number(entry.amount);
      movements.push({ date: entry.createdAt, kind: 'RETURN', label: `مرتجع من الفاتورة ${number}`, debit: 0, credit: Number(entry.amount) });
    }
    // Returns recorded before returns were dated: shown on the invoice's own day.
    const undated = money(Number(purchase.returned) - dated);
    if (undated > 0) movements.push({ date: new Date(purchase.createdAt.getTime() + 2), kind: 'RETURN', label: `مرتجع من الفاتورة ${number}`, debit: 0, credit: undated });
  }
  for (const payment of supplier.payments) {
    movements.push({ date: payment.paidAt, kind: 'PAYMENT', label: payment.note ? `سداد — ${payment.note}` : 'سداد', debit: 0, credit: Number(payment.amount) });
  }
  return { supplier: { id: supplier.id, name: supplier.name, phone: supplier.phone }, ...build(Number(supplier.openingBalance), movements, from, to) };
}

export const supplierBalance = async (client: Client, supplierId: string) => (await supplierStatement(client, supplierId)).closing;

/** Everything on one customer's account. A positive balance is what the customer owes; negative is credit they hold. */
export async function customerStatement(client: Client, customerId: string, from?: Date, to?: Date) {
  const [customer, onAccount, returns, payments] = await Promise.all([
    client.customer.findUniqueOrThrow({ where: { id: customerId } }),
    client.salePayment.findMany({ where: { method: 'CREDIT', sale: { customerId } }, include: { sale: { select: { seq: true, createdAt: true, total: true } } } }),
    client.saleReturn.findMany({ where: { method: 'CREDIT', sale: { customerId } }, include: { sale: { select: { seq: true } } } }),
    client.customerPayment.findMany({ where: { customerId } }),
  ]);
  const movements: Movement[] = [];
  for (const entry of onAccount) {
    const whole = Number(entry.amount) === Number(entry.sale.total);
    movements.push({
      date: entry.sale.createdAt,
      kind: 'SALE',
      label: whole ? `فاتورة ${saleNumber(entry.sale.seq)} على الحساب` : `فاتورة ${saleNumber(entry.sale.seq)} — الجزء اللي على الحساب`,
      debit: Number(entry.amount),
      credit: 0,
    });
  }
  for (const entry of returns) {
    movements.push({ date: entry.createdAt, kind: 'RETURN', label: `مرتجع من فاتورة ${saleNumber(entry.sale.seq)}`, debit: 0, credit: Number(entry.amount) });
  }
  const names: Record<string, string> = { PAYMENT: 'تحصيل', DEPOSIT: 'عربون حجز', REFUND: 'ردّ فلوس للعميل' };
  for (const payment of payments) {
    const amount = Number(payment.amount);
    const label = `${names[payment.kind] ?? 'تحصيل'}${payment.note ? ` — ${payment.note}` : ''}`;
    movements.push({ date: payment.createdAt, kind: payment.kind, label, debit: amount < 0 ? -amount : 0, credit: amount > 0 ? amount : 0 });
  }
  return {
    customer: { id: customer.id, name: customer.name, phone: customer.phone, creditLimit: customer.creditLimit === null ? null : Number(customer.creditLimit), points: customer.points },
    ...build(Number(customer.openingBalance), movements, from, to),
  };
}

export const customerBalance = async (client: Client, customerId: string) => (await customerStatement(client, customerId)).closing;

/** Balances of many customers at once, for the list. */
export async function customerBalances(client: Client, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const [customers, onAccount, returns, payments] = await Promise.all([
    client.customer.findMany({ where: { id: { in: ids } }, select: { id: true, openingBalance: true } }),
    client.salePayment.findMany({ where: { method: 'CREDIT', sale: { customerId: { in: ids } } }, select: { amount: true, sale: { select: { customerId: true } } } }),
    client.saleReturn.findMany({ where: { method: 'CREDIT', sale: { customerId: { in: ids } } }, select: { amount: true, sale: { select: { customerId: true } } } }),
    client.customerPayment.groupBy({ by: ['customerId'], where: { customerId: { in: ids } }, _sum: { amount: true } }),
  ]);
  const balances = new Map(customers.map((customer) => [customer.id, Number(customer.openingBalance)]));
  const add = (id: string | null, amount: number) => id && balances.set(id, money((balances.get(id) ?? 0) + amount));
  for (const entry of onAccount) add(entry.sale.customerId, Number(entry.amount));
  for (const entry of returns) add(entry.sale.customerId, -Number(entry.amount));
  for (const entry of payments) add(entry.customerId, -Number(entry._sum.amount ?? 0));
  return balances;
}
