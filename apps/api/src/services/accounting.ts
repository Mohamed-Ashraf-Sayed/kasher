import type { LedgerGroup } from '@prisma/client';
import { prisma } from '../db.js';
import { money } from '../lib/http.js';

/**
 * The books. Every entry here is double-entry and balanced.
 *
 * Day-to-day entries are not typed in: they are worked out from the shop's own documents each time
 * a report is asked for (an invoice is a debit to the till and a credit to sales, and so on), so the
 * books cannot drift from the documents. What a person does record — opening balances, capital,
 * drawings, profit distribution, corrections — is stored in JournalEntry and read alongside.
 *
 * Money whose other side the documents do not say (a drawer movement with a free-text reason, a
 * supplier paid outside the system) goes to SUSPENSE, where it stays visible until someone files it.
 */

export interface Line {
  key: string;
  debit: number;
  credit: number;
  partnerId?: string | null;
}

export interface Entry {
  id: string;
  date: Date;
  /** What produced it, as shown in the journal: «فاتورة بيع», «مصروف»… */
  source: string;
  memo: string;
  /** Set for entries a person recorded, which can be deleted. */
  manual?: { id: string; seq: number; kind: string };
  lines: Line[];
}

const SYSTEM: [key: string, code: string, name: string, group: LedgerGroup][] = [
  ['TILL', '1101', 'نقدية أدراج الكاشير', 'ASSET'],
  ['HELD', '1102', 'نقدية بالمحل بعد تقفيل الورديات', 'ASSET'],
  ['UNDEPOSITED', '1190', 'تحصيلات إلكترونية غير موجّهة لحساب', 'ASSET'],
  ['CUSTOMERS', '1301', 'العملاء (آجل وعرابين)', 'ASSET'],
  ['CARRIERS', '1302', 'مستحقات عند شركات الشحن', 'ASSET'],
  ['INVENTORY', '1401', 'المخزون', 'ASSET'],
  ['FIXED_ASSETS', '1501', 'أصول ثابتة وتجهيزات', 'ASSET'],
  ['SUSPENSE', '1901', 'حساب معلّق (حركات غير مبوّبة)', 'ASSET'],
  ['TRANSFERS', '1902', 'تحويلات بين الحسابات', 'ASSET'],
  ['SUPPLIERS', '2101', 'الموردون', 'LIABILITY'],
  ['VAT', '2201', 'ضريبة القيمة المضافة', 'LIABILITY'],
  ['LOANS', '2301', 'قروض والتزامات أخرى', 'LIABILITY'],
  ['CAPITAL', '3101', 'رأس المال', 'EQUITY'],
  ['PARTNER_CURRENT', '3201', 'جاري الشركاء', 'EQUITY'],
  ['RETAINED', '3301', 'أرباح موزّعة على الشركاء', 'EQUITY'],
  ['OPENING', '3401', 'أرصدة افتتاحية', 'EQUITY'],
  ['SALES', '4101', 'مبيعات المحل', 'REVENUE'],
  ['ONLINE_SALES', '4102', 'مبيعات الأونلاين', 'REVENUE'],
  ['SALES_RETURNS', '4103', 'مردودات المبيعات', 'REVENUE'],
  ['SHIPPING_INCOME', '4201', 'إيراد الشحن', 'REVENUE'],
  ['OTHER_INCOME', '4301', 'إيرادات أخرى', 'REVENUE'],
  ['PURCHASE_DISCOUNT', '4302', 'خصم مكتسب من الموردين', 'REVENUE'],
  ['COGS', '5101', 'تكلفة البضاعة المباعة', 'COGS'],
  ['STOCK_ADJ', '5102', 'هالك وتسويات المخزون', 'COGS'],
  ['STOCK_REVALUE', '5103', 'فروق تقييم المخزون', 'COGS'],
  ['SHIPPING_COST', '6101', 'مصاريف الشحن', 'OPEX'],
  ['TILL_DIFF', '6102', 'عجز وزيادة الدرج', 'OPEX'],
];

/** Expense categories every shop starts with, and which side of the income statement they sit on. */
const EXPENSES: [name: string, group: LedgerGroup][] = [
  ['إيجار', 'OPEX'],
  ['مرتبات', 'OPEX'],
  ['كهرباء ومياه', 'OPEX'],
  ['تسويق وإعلانات', 'OPEX'],
  ['صيانة', 'OPEX'],
  ['أكياس وتغليف', 'OPEX'],
  ['أدوات مكتبية', 'ADMIN'],
  ['رسوم بنكية', 'ADMIN'],
  ['اتصالات وإنترنت', 'ADMIN'],
  ['تراخيص ورسوم حكومية', 'ADMIN'],
  ['أخرى', 'ADMIN'],
];

/** Accounts kept in step with their own screens; a hand-written entry may not touch them. */
export const CONTROL_KEYS = new Set(['TILL', 'HELD', 'CUSTOMERS', 'SUPPLIERS', 'CARRIERS', 'INVENTORY', 'TRANSFERS', 'UNDEPOSITED']);

const PREFIX: Record<LedgerGroup, string> = { ASSET: '16', LIABILITY: '24', EQUITY: '35', REVENUE: '44', COGS: '52', OPEX: '62', ADMIN: '71' };
export const DEBIT_NORMAL = new Set<LedgerGroup>(['ASSET', 'COGS', 'OPEX', 'ADMIN']);

export async function nextCode(group: LedgerGroup) {
  const taken = await prisma.ledgerAccount.findMany({ where: { code: { startsWith: PREFIX[group] }, system: false }, select: { code: true } });
  const used = new Set(taken.map((row) => row.code));
  for (let index = 1; ; index++) {
    const code = `${PREFIX[group]}${String(index).padStart(2, '0')}`;
    if (!used.has(code)) return code;
  }
}

/** Make sure every account the entries can land in has a row: the fixed ones, each safe and bank, each expense category. */
export async function ensureChart() {
  const existing = new Map((await prisma.ledgerAccount.findMany()).map((row) => [row.key, row]));
  const missing = SYSTEM.filter(([key]) => !existing.has(key));
  if (missing.length) {
    await prisma.ledgerAccount.createMany({ data: missing.map(([key, code, name, group]) => ({ key, code, name, group, system: true })), skipDuplicates: true });
  }
  const treasury = await prisma.account.findMany({ orderBy: { createdAt: 'asc' } });
  for (const [index, account] of treasury.entries()) {
    const key = `TREASURY:${account.id}`;
    const code = `12${String(index + 1).padStart(2, '0')}`;
    const row = existing.get(key);
    if (!row) await prisma.ledgerAccount.create({ data: { key, code, name: account.name, group: 'ASSET', system: true } });
    else if (row.name !== account.name || row.code !== code) await prisma.ledgerAccount.update({ where: { id: row.id }, data: { name: account.name, code } });
  }
  const categories = new Set([...(await prisma.expense.findMany({ distinct: ['category'], select: { category: true } })).map((row) => row.category)]);
  const first = !([...existing.keys()].some((key) => key.startsWith('EXP:')));
  const wanted = new Map<string, LedgerGroup>(first ? EXPENSES : []);
  for (const name of categories) if (!wanted.has(name)) wanted.set(name, EXPENSES.find(([known]) => known === name)?.[1] ?? 'OPEX');
  for (const [name, group] of wanted) {
    if (existing.has(`EXP:${name}`)) continue;
    await prisma.ledgerAccount.create({ data: { key: `EXP:${name}`, code: await nextCode(group), name, group } });
    existing.set(`EXP:${name}`, {} as never);
  }
  return prisma.ledgerAccount.findMany({ orderBy: { code: 'asc' } });
}

const ELECTRONIC = new Set(['CARD', 'WALLET', 'INSTAPAY']);
const saleNo = (seq: number) => `F-${String(seq).padStart(5, '0')}`;

/** Every entry in the books, oldest first. */
export async function buildJournal(): Promise<Entry[]> {
  const [
    accountEntries,
    accounts,
    sales,
    saleReturns,
    movements,
    customers,
    suppliers,
    customerPayments,
    supplierPayments,
    purchases,
    expenses,
    shifts,
    cashMovements,
    orders,
    settlements,
    onlinePostings,
    refunds,
    manual,
    variants,
    reserved,
  ] = await Promise.all([
    prisma.accountEntry.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.account.findMany(),
    prisma.sale.findMany({ include: { payments: true, items: { select: { variantId: true, unitCost: true, quantity: true } } } }),
    prisma.saleReturn.findMany({ where: { amount: { gt: 0 } }, include: { sale: { select: { id: true, seq: true, total: true, vat: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.stockMovement.findMany({
      where: { reason: { in: ['INITIAL', 'WOO_IMPORT', 'ADJUSTMENT', 'DAMAGE', 'GIFT', 'SALE_RETURN', 'ONLINE_ORDER', 'ONLINE_RETURN', 'ONLINE_CANCEL'] } },
      select: { variantId: true, delta: true, reason: true, refId: true, createdAt: true, variant: { select: { product: { select: { costPrice: true } } } } },
    }),
    prisma.customer.findMany({ where: { NOT: { openingBalance: 0 } }, select: { id: true, name: true, openingBalance: true, createdAt: true } }),
    prisma.supplier.findMany({ where: { NOT: { openingBalance: 0 } }, select: { id: true, name: true, openingBalance: true, createdAt: true } }),
    prisma.customerPayment.findMany({ include: { customer: { select: { name: true } } } }),
    prisma.supplierPayment.findMany({ include: { supplier: { select: { name: true } } } }),
    prisma.purchase.findMany({ include: { returns: true, supplier: { select: { name: true } } } }),
    prisma.expense.findMany(),
    prisma.shift.findMany({ include: { user: { select: { name: true } } } }),
    prisma.cashMovement.findMany(),
    prisma.onlineOrder.findMany({ where: { deliveredAt: { not: null }, status: { not: 'CANCELLED' } }, include: { shipment: true } }),
    prisma.carrierSettlement.findMany({ include: { carrier: { select: { name: true } } } }),
    prisma.onlinePosting.findMany(),
    prisma.orderRefund.findMany({ include: { order: { select: { seq: true } } } }),
    prisma.journalEntry.findMany({ include: { lines: true } }),
    prisma.variant.findMany({ where: { quantity: { not: 0 } }, select: { quantity: true, product: { select: { costPrice: true } } } }),
    prisma.reservationItem.findMany({ where: { reservation: { status: 'OPEN' } }, select: { quantity: true, variant: { select: { product: { select: { costPrice: true } } } } } }),
  ]);

  const entries: Entry[] = [];
  /** Add a balanced entry from signed parts: positive is a debit, negative a credit. Anything left over goes to suspense. */
  const post = (id: string, date: Date, source: string, memo: string, parts: [key: string, amount: number][]) => {
    const totals = new Map<string, number>();
    for (const [key, amount] of parts) if (amount) totals.set(key, money((totals.get(key) ?? 0) + amount));
    const gap = money([...totals.values()].reduce((a, b) => a + b, 0));
    if (Math.abs(gap) >= 0.01) totals.set('SUSPENSE', money((totals.get('SUSPENSE') ?? 0) - gap));
    const lines = [...totals.entries()].filter(([, amount]) => Math.abs(amount) >= 0.01).map(([key, amount]) => ({ key, debit: amount > 0 ? amount : 0, credit: amount < 0 ? -amount : 0 }));
    // Debits first, as a journal reads.
    lines.sort((a, b) => Number(b.debit > 0) - Number(a.debit > 0));
    if (lines.length) entries.push({ id, date, source, memo, lines });
  };

  // Money that reached a safe or a bank for a document is found by the document's id, and used once.
  const byRef = new Map<string, typeof accountEntries>();
  for (const row of accountEntries) if (row.refId) byRef.set(row.refId, [...(byRef.get(row.refId) ?? []), row]);
  const used = new Set<string>();
  const take = (refId: string, kind: string, amount?: number, one = false) => {
    const found = (byRef.get(refId) ?? []).filter((row) => !used.has(row.id) && row.kind === kind && (amount === undefined || Math.abs(Number(row.amount) - amount) < 0.01));
    const rows = one ? found.slice(0, 1) : found;
    for (const row of rows) used.add(row.id);
    return rows.map((row) => [`TREASURY:${row.accountId}`, Number(row.amount)] as [string, number]);
  };
  const sumOf = (parts: [string, number][]) => money(parts.reduce((sum, [, amount]) => sum + amount, 0));

  for (const account of accounts) {
    post(`open-account-${account.id}`, account.createdAt, 'رصيد افتتاحي', `رصيد افتتاحي «${account.name}»`, [[`TREASURY:${account.id}`, Number(account.openingBalance)], ['OPENING', -Number(account.openingBalance)]]);
  }
  for (const customer of customers) {
    post(`open-customer-${customer.id}`, customer.createdAt, 'رصيد افتتاحي', `رصيد افتتاحي للعميل ${customer.name}`, [['CUSTOMERS', Number(customer.openingBalance)], ['OPENING', -Number(customer.openingBalance)]]);
  }
  for (const supplier of suppliers) {
    post(`open-supplier-${supplier.id}`, supplier.createdAt, 'رصيد افتتاحي', `رصيد افتتاحي للمورد ${supplier.name}`, [['OPENING', Number(supplier.openingBalance)], ['SUPPLIERS', -Number(supplier.openingBalance)]]);
  }

  const costOfSaleItem = new Map<string, number>();
  for (const sale of sales) {
    const total = Number(sale.total);
    const vat = Number(sale.vat);
    const credit = Number(sale.exchangeCredit);
    const cash = sale.shiftId ? 'TILL' : 'SUSPENSE';
    const parts: [string, number][] = [];
    let electronic = 0;
    for (const payment of sale.payments) {
      const amount = Number(payment.amount);
      if (payment.method === 'CASH') parts.push([cash, amount]);
      else if (payment.method === 'CREDIT') parts.push(['CUSTOMERS', amount]);
      else electronic += amount;
    }
    const banked = take(sale.id, 'SALE');
    parts.push(...banked, ['UNDEPOSITED', money(electronic - sumOf(banked))]);
    // Pieces handed back on an exchange paid for part of this invoice.
    parts.push(['SALES_RETURNS', credit], ['SALES', -(total + credit - vat)], ['VAT', -vat]);
    let cost = 0;
    for (const item of sale.items) {
      cost += Number(item.unitCost ?? 0) * item.quantity;
      costOfSaleItem.set(`${sale.id}:${item.variantId}`, Number(item.unitCost ?? 0));
    }
    parts.push(['COGS', money(cost)], ['INVENTORY', -money(cost)]);
    post(`sale-${sale.id}`, sale.createdAt, credit > 0 ? 'فاتورة استبدال' : 'فاتورة بيع', `فاتورة ${saleNo(sale.seq)}${sale.customerName ? ` — ${sale.customerName}` : ''}`, parts);
  }

  const REFUND_BY: Record<string, string> = { CASH: 'كاش', CARD: 'فيزا', WALLET: 'محفظة', INSTAPAY: 'إنستاباي', CREDIT: 'على حساب العميل' };
  for (const entry of saleReturns) {
    const amount = Number(entry.amount);
    const vat = Number(entry.sale.total) > 0 ? money((amount * Number(entry.sale.vat)) / Number(entry.sale.total)) : 0;
    const from: [string, number][] =
      entry.method === 'CASH'
        ? [[entry.shiftId ? 'TILL' : 'SUSPENSE', -amount]]
        : entry.method === 'CREDIT'
          ? [['CUSTOMERS', -amount]]
          : take(entry.sale.id, 'SALE_REFUND', -amount, true);
    post(`sale-return-${entry.id}`, entry.createdAt, entry.exchangeSaleId ? 'رد فرق استبدال' : 'مرتجع بيع', `${entry.exchangeSaleId ? 'رد فرق استبدال' : 'مرتجع'} من فاتورة ${saleNo(entry.sale.seq)} — ${REFUND_BY[entry.method] ?? entry.method}${entry.reason ? ` — ${entry.reason}` : ''}`, [
      ['SALES_RETURNS', amount - vat],
      ['VAT', vat],
      ...from,
      ['UNDEPOSITED', from.length ? 0 : -amount],
    ]);
  }

  // Stock that moved for a reason other than a sale or a purchase, valued at cost and grouped by day.
  const stockNames: Record<string, [source: string, contra: string]> = {
    INITIAL: ['مخزون افتتاحي', 'OPENING'],
    WOO_IMPORT: ['مخزون افتتاحي', 'OPENING'],
    ADJUSTMENT: ['تسوية مخزون', 'STOCK_ADJ'],
    DAMAGE: ['هالك', 'STOCK_ADJ'],
    GIFT: ['هدايا', 'STOCK_ADJ'],
    SALE_RETURN: ['رجوع بضاعة مرتجعة', 'COGS'],
    ONLINE_ORDER: ['تكلفة طلب أونلاين', 'COGS'],
    ONLINE_RETURN: ['رجوع بضاعة طلب أونلاين', 'COGS'],
    ONLINE_CANCEL: ['إلغاء طلب أونلاين', 'COGS'],
  };
  const stockGroups = new Map<string, { date: Date; reason: string; value: number }>();
  for (const move of movements) {
    const cost = move.reason === 'SALE_RETURN' && move.refId ? (costOfSaleItem.get(`${move.refId}:${move.variantId}`) ?? Number(move.variant.product.costPrice ?? 0)) : Number(move.variant.product.costPrice ?? 0);
    const key = `${move.createdAt.toLocaleDateString('en-CA')}-${move.reason}`;
    const group = stockGroups.get(key) ?? { date: move.createdAt, reason: move.reason, value: 0 };
    group.value += move.delta * cost;
    stockGroups.set(key, group);
  }
  for (const [key, group] of stockGroups) {
    const [source, contra] = stockNames[group.reason];
    post(`stock-${key}`, group.date, source, `${source} — بالتكلفة`, [['INVENTORY', money(group.value)], [contra, -money(group.value)]]);
  }

  for (const payment of customerPayments) {
    const amount = Number(payment.amount);
    const to: [string, number][] =
      payment.method === 'CASH' ? [[payment.shiftId ? 'TILL' : 'SUSPENSE', amount]] : ELECTRONIC.has(payment.method) ? take(payment.id, 'CUSTOMER_PAYMENT') : [['SUSPENSE', amount]];
    const label = payment.kind === 'DEPOSIT' ? 'عربون حجز' : amount < 0 ? 'ردّ للعميل' : 'تحصيل من عميل';
    post(`customer-payment-${payment.id}`, payment.createdAt, label, `${label} — ${payment.customer.name}`, [...to, ['UNDEPOSITED', money(amount - sumOf(to))], ['CUSTOMERS', -amount]]);
  }

  for (const purchase of purchases) {
    const number = `P-${String(purchase.seq).padStart(4, '0')}`;
    post(`purchase-${purchase.id}`, purchase.createdAt, 'فاتورة شراء', `فاتورة شراء ${number} — ${purchase.supplier.name}`, [['INVENTORY', Number(purchase.total)], ['SUPPLIERS', -Number(purchase.total)]]);
    if (Number(purchase.paid) > 0) {
      const from = take(purchase.id, 'PURCHASE');
      post(`purchase-paid-${purchase.id}`, new Date(purchase.createdAt.getTime() + 1), 'سداد مورد', `مدفوع مع فاتورة الشراء ${number}`, [['SUPPLIERS', Number(purchase.paid)], ...from, ['SUSPENSE', -money(Number(purchase.paid) + sumOf(from))]]);
    }
    let dated = 0;
    for (const entry of purchase.returns) {
      dated += Number(entry.amount);
      post(`purchase-return-${entry.id}`, entry.createdAt, 'مرتجع شراء', `مرتجع للمورد ${purchase.supplier.name} من ${number}`, [['SUPPLIERS', Number(entry.amount)], ['INVENTORY', -Number(entry.amount)]]);
    }
    const undated = money(Number(purchase.returned) - dated);
    if (undated > 0) post(`purchase-return-old-${purchase.id}`, new Date(purchase.createdAt.getTime() + 2), 'مرتجع شراء', `مرتجع للمورد ${purchase.supplier.name} من ${number}`, [['SUPPLIERS', undated], ['INVENTORY', -undated]]);
  }

  for (const payment of supplierPayments) {
    if (payment.method === 'DISCOUNT') {
      post(`supplier-discount-${payment.id}`, payment.paidAt, 'خصم مكتسب', `خصم من المورد ${payment.supplier.name}${payment.note ? ` — ${payment.note}` : ''}`, [['SUPPLIERS', Number(payment.amount)], ['PURCHASE_DISCOUNT', -Number(payment.amount)]]);
      continue;
    }
    const from = take(payment.id, 'SUPPLIER_PAYMENT');
    post(`supplier-payment-${payment.id}`, payment.paidAt, 'سداد مورد', `سداد للمورد ${payment.supplier.name}${payment.note ? ` — ${payment.note}` : ''}`, [['SUPPLIERS', Number(payment.amount)], ...from, ['SUSPENSE', -money(Number(payment.amount) + sumOf(from))]]);
  }

  for (const expense of expenses) {
    const from = take(expense.id, 'EXPENSE');
    post(`expense-${expense.id}`, expense.spentAt, 'مصروف', `${expense.category}${expense.note ? ` — ${expense.note}` : ''}`, [[`EXP:${expense.category}`, Number(expense.amount)], ...from, ['SUSPENSE', -money(Number(expense.amount) + sumOf(from))]]);
  }

  for (const shift of shifts) {
    const label = `وردية رقم ${shift.seq} (${shift.user.name})`;
    post(`shift-open-${shift.id}`, shift.openedAt, 'فتح وردية', `عهدة ${label}`, [['TILL', Number(shift.openingCash)], ['HELD', -Number(shift.openingCash)]]);
    if (shift.closedAt && shift.expectedCash !== null && shift.countedCash !== null) {
      const expected = Number(shift.expectedCash);
      const counted = Number(shift.countedCash);
      const deposit = take(shift.id, 'SHIFT_DEPOSIT');
      post(`shift-close-${shift.id}`, shift.closedAt, 'تقفيل وردية', `تقفيل ${label}`, [['TILL', -expected], ['TILL_DIFF', money(expected - counted)], ...deposit, ['HELD', money(counted - sumOf(deposit))]]);
    }
  }
  for (const move of cashMovements) {
    post(`cash-${move.id}`, move.createdAt, Number(move.amount) > 0 ? 'إيداع في الدرج' : 'سحب من الدرج', move.reason, [['TILL', Number(move.amount)], ['SUSPENSE', -Number(move.amount)]]);
  }

  for (const order of orders) {
    const number = `W-${String(order.seq).padStart(5, '0')}`;
    const fee = Number(order.shipment?.fee ?? 0);
    post(`order-${order.id}`, order.deliveredAt!, 'طلب أونلاين', `تسليم الطلب ${number} — ${order.customerName}`, [
      [order.prepaid ? 'UNDEPOSITED' : 'CARRIERS', Number(order.total)],
      ['SALES_RETURNS', Number(order.exchangeCredit)],
      ['ONLINE_SALES', -Number(order.subtotal)],
      ['SHIPPING_INCOME', -Number(order.shippingFee)],
      // What the carrier keeps for the trip comes off what it owes.
      ['SHIPPING_COST', fee],
      ['CARRIERS', -fee],
    ]);
  }
  const online = new Map(onlinePostings.map(p => [p.refId, p]));
  for (const settlement of settlements) {
    const doc = online.get(settlement.id);
    const incoming = take(settlement.id, 'CARRIER_SETTLEMENT');
    const memo = doc ? `#${doc.seq} · ${doc.note} · ${doc.accountName} · ${doc.userName}${doc.reference ? ' · ' + doc.reference : ''}` : `توريد من ${settlement.carrier.name} ${settlement.note ?? ''}`;
    post(`settlement-${settlement.id}`, settlement.createdAt, 'توريد شركة شحن', memo,
      [...incoming, ['CARRIERS', -Number(settlement.amount)]]);
  }
  for (const refund of refunds) {
    const doc = online.get(refund.id);
    const outgoing = take(refund.id, 'ORDER_REFUND');
    if (doc?.method === 'CARRIER') outgoing.push(['CARRIERS', Number(doc.amount)]);
    const memo = doc ? `#${doc.seq} · ${doc.note} · ${doc.accountName} · ${doc.userName}${doc.reference ? ' · ' + doc.reference : ''}` : `مرتجع من الطلب W-${String(refund.order.seq).padStart(5, '0')}`;
    post(`order-refund-${refund.id}`, refund.createdAt, 'مرتجع أونلاين', memo,
      [['SALES_RETURNS', Number(refund.amount)], ['SHIPPING_COST', Number(refund.shippingCost)], ...outgoing]);
  }

  // Whatever moved in a safe or a bank that no document claimed.
  const accountName = new Map(accounts.map((account) => [account.id, account.name]));
  for (const row of accountEntries) {
    if (used.has(row.id) || row.kind === 'JOURNAL') continue;
    const transfer = row.kind === 'TRANSFER';
    post(`treasury-${row.id}`, row.createdAt, transfer ? 'تحويل' : 'حركة خزنة', row.note ?? `حركة على «${accountName.get(row.accountId) ?? ''}»`, [[`TREASURY:${row.accountId}`, Number(row.amount)], [transfer ? 'TRANSFERS' : 'SUSPENSE', -Number(row.amount)]]);
  }

  const kinds: Record<string, string> = { OPENING: 'رصيد افتتاحي', CAPITAL: 'رأس مال', WITHDRAWAL: 'مسحوبات شريك', DISTRIBUTION: 'توزيع أرباح', MANUAL: 'قيد يدوي' };
  for (const record of manual) {
    entries.push({
      id: `journal-${record.id}`,
      date: record.date,
      source: kinds[record.kind] ?? 'قيد يدوي',
      memo: record.memo,
      manual: { id: record.id, seq: record.seq, kind: record.kind },
      lines: record.lines.map((line) => ({ key: line.accountKey, debit: Number(line.debit), credit: Number(line.credit), partnerId: line.partnerId })),
    });
  }

  // The shelf is the truth: bring the stock account to what is on hand at today's cost, as a count would.
  const onHand = money(
    variants.reduce((sum, variant) => sum + variant.quantity * Number(variant.product.costPrice ?? 0), 0) +
      reserved.reduce((sum, item) => sum + item.quantity * Number(item.variant.product.costPrice ?? 0), 0),
  );
  const booked = money(entries.reduce((sum, entry) => sum + entry.lines.reduce((inner, line) => inner + (line.key === 'INVENTORY' ? line.debit - line.credit : 0), 0), 0));
  post('stock-revalue', new Date(), 'تقييم المخزون', 'مطابقة حساب المخزون على الكميات الموجودة بتكلفتها الحالية', [['INVENTORY', money(onHand - booked)], ['STOCK_REVALUE', -money(onHand - booked)]]);

  return entries.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export interface Balance {
  /** Debit minus credit before the period. */
  opening: number;
  debit: number;
  credit: number;
  /** Debit minus credit at the end of the period. */
  closing: number;
}

/** Totals per account. `from` is inclusive and `to` exclusive; either may be left out. */
export function balances(entries: Entry[], from?: Date, to?: Date) {
  const result = new Map<string, Balance>();
  for (const entry of entries) {
    if (to && entry.date >= to) continue;
    const before = Boolean(from && entry.date < from);
    for (const line of entry.lines) {
      const row = result.get(line.key) ?? { opening: 0, debit: 0, credit: 0, closing: 0 };
      if (before) row.opening = money(row.opening + line.debit - line.credit);
      else {
        row.debit = money(row.debit + line.debit);
        row.credit = money(row.credit + line.credit);
      }
      row.closing = money(row.opening + row.debit - row.credit);
      result.set(line.key, row);
    }
  }
  return result;
}

type Account = { key: string; code: string; name: string; group: LedgerGroup };
const RESULT_GROUPS = new Set<LedgerGroup>(['REVENUE', 'COGS', 'OPEX', 'ADMIN']);

/** Revenue, cost of goods, the two kinds of expenses, and what is left. */
export function incomeStatement(entries: Entry[], chart: Account[], from?: Date, to?: Date) {
  const totals = balances(entries, from, to);
  const section = (group: LedgerGroup) => {
    const rows = chart
      .filter((account) => account.group === group)
      .map((account) => {
        const row = totals.get(account.key);
        const moved = row ? row.debit - row.credit : 0;
        // Revenue reads as credit; costs and expenses as debit.
        return { key: account.key, code: account.code, name: account.name, amount: money(group === 'REVENUE' ? -moved : moved) };
      })
      .filter((row) => row.amount !== 0);
    return { rows, total: money(rows.reduce((sum, row) => sum + row.amount, 0)) };
  };
  const revenue = section('REVENUE');
  const cogs = section('COGS');
  const operating = section('OPEX');
  const admin = section('ADMIN');
  const gross = money(revenue.total - cogs.total);
  return { revenue, cogs, gross, operating, admin, net: money(gross - operating.total - admin.total) };
}

/** Profit or loss up to a moment, from the first entry. */
export function resultUntil(entries: Entry[], chart: Account[], to?: Date) {
  const groups = new Map(chart.map((account) => [account.key, account.group]));
  let result = 0;
  for (const entry of entries) {
    if (to && entry.date >= to) continue;
    for (const line of entry.lines) if (RESULT_GROUPS.has(groups.get(line.key) ?? 'ASSET')) result += line.credit - line.debit;
  }
  return money(result);
}

/** What the shop owns and owes at a moment. The year's profit so far is shown apart from earlier years'. */
export function balanceSheet(entries: Entry[], chart: Account[], to: Date) {
  const totals = balances(entries, undefined, to);
  const rowsOf = (group: LedgerGroup) =>
    chart
      .filter((account) => account.group === group)
      .map((account) => {
        const closing = totals.get(account.key)?.closing ?? 0;
        return { key: account.key, code: account.code, name: account.name, amount: money(DEBIT_NORMAL.has(group) ? closing : -closing) };
      })
      .filter((row) => row.amount !== 0);
  const yearStart = new Date(new Date(to.getTime() - 1).getFullYear(), 0, 1);
  const earlier = resultUntil(entries, chart, yearStart);
  const thisYear = money(resultUntil(entries, chart, to) - earlier);
  const assets = rowsOf('ASSET');
  const liabilities = rowsOf('LIABILITY');
  const equity = [
    ...rowsOf('EQUITY'),
    ...(earlier !== 0 ? [{ key: 'EARLIER', code: '3501', name: 'أرباح وخسائر سنوات سابقة', amount: earlier }] : []),
    { key: 'YEAR', code: '3502', name: thisYear >= 0 ? 'صافي ربح السنة حتى التاريخ' : 'صافي خسارة السنة حتى التاريخ', amount: thisYear },
  ];
  const total = (rows: { amount: number }[]) => money(rows.reduce((sum, row) => sum + row.amount, 0));
  return { assets, liabilities, equity, totals: { assets: total(assets), liabilities: total(liabilities), equity: total(equity) } };
}

/** Each partner's capital and current account, and the profit not yet handed out. */
export function partnerBalances(entries: Entry[], chart: Account[]) {
  const capital = new Map<string, number>();
  const current = new Map<string, number>();
  let distributed = 0;
  for (const entry of entries) {
    for (const line of entry.lines) {
      const amount = line.credit - line.debit;
      if (line.key === 'RETAINED') distributed -= amount;
      if (!line.partnerId) continue;
      if (line.key === 'CAPITAL') capital.set(line.partnerId, money((capital.get(line.partnerId) ?? 0) + amount));
      if (line.key === 'PARTNER_CURRENT') current.set(line.partnerId, money((current.get(line.partnerId) ?? 0) + amount));
    }
  }
  const result = resultUntil(entries, chart);
  return { capital, current, result, distributed: money(distributed), undistributed: money(result - distributed) };
}
