import { prisma, type Tx } from '../db.js';
import { HttpError, money } from './http.js';
import { getSetting, setSetting, type AccountSettings } from './settings.js';

type Client = Tx | typeof prisma;
export type NonCashMethod = 'CARD' | 'WALLET' | 'INSTAPAY';

/** The first time accounts are needed: a safe, a bank account and a wallet, with card and InstaPay going to the bank. */
export async function ensureDefaultAccounts() {
  if ((await prisma.account.count()) > 0) return;
  const [safe, bank, wallet] = await prisma.$transaction([
    prisma.account.create({ data: { name: 'الخزنة الرئيسية', type: 'SAFE' } }),
    prisma.account.create({ data: { name: 'حساب البنك', type: 'BANK' } }),
    prisma.account.create({ data: { name: 'المحفظة الإلكترونية', type: 'WALLET' } }),
  ]);
  await setSetting('accounts', { safe: safe.id, CARD: bank.id, INSTAPAY: bank.id, WALLET: wallet.id });
}

export async function accountBalance(client: Client, accountId: string) {
  const [account, entries] = await Promise.all([
    client.account.findUnique({ where: { id: accountId } }),
    client.accountEntry.aggregate({ where: { accountId }, _sum: { amount: true } }),
  ]);
  if (!account) throw new HttpError(404, 'الحساب غير موجود');
  return money(Number(account.openingBalance) + Number(entries._sum.amount ?? 0));
}

interface EntryInput {
  accountId: string;
  /** Positive is money in. */
  amount: number;
  kind: string;
  note?: string | null;
  refId?: string | null;
  userId?: string | null;
  /** Money that already left for another reason (a refund on a card) is recorded even if the account goes negative. */
  allowOverdraw?: boolean;
  hideBalance?: boolean;
  createdAt?: Date;
}

/** The only place account balances change. Paying out more than an account holds is refused. */
export async function postEntry(tx: Tx, input: EntryInput) {
  if (input.amount === 0) return;
  // Concurrent withdrawals must see the previous commit before checking available funds.
  if (input.amount < 0) await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${input.accountId} FOR UPDATE`;
  const account = await tx.account.findUnique({ where: { id: input.accountId } });
  if (!account || !account.active) throw new HttpError(400, 'الحساب ده مش موجود أو موقوف');
  if (input.amount < 0 && !input.allowOverdraw) {
    const balance = await accountBalance(tx, account.id);
    if (money(balance + input.amount) < 0) throw new HttpError(409, input.hideBalance ? 'رصيد الخزنة غير كافٍ. راجع المدير.' : `رصيد «${account.name}» مش كفاية — المتاح ${balance} ج.م`);
  }
  await tx.accountEntry.create({
    data: {
      accountId: account.id,
      amount: money(input.amount),
      kind: input.kind,
      note: input.note || null,
      refId: input.refId || null,
      userId: input.userId || null,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}

/** Money paid by card, wallet or InstaPay goes to the account set for that method, if one is set. */
export async function postByMethod(tx: Tx, method: string, input: Omit<EntryInput, 'accountId'>) {
  if (method !== 'CARD' && method !== 'WALLET' && method !== 'INSTAPAY') return;
  const mapping: AccountSettings = await getSetting('accounts');
  const accountId = mapping[method];
  if (!accountId) return;
  const account = await tx.account.findUnique({ where: { id: accountId } });
  if (!account || !account.active) return;
  await postEntry(tx, { ...input, accountId, allowOverdraw: true });
}
