'use client';

import useSWR from 'swr';
import { fetcher } from '@/lib/api';
import { accountTypeLabels, egp } from '@/lib/format';
import type { AccountsResponse } from '@/lib/types';
import { Select } from '@/components/ui';

/** The shop's money accounts (safe, bank, wallets). Balances come only for accounts that run the treasury. */
export function useAccounts(enabled = true) {
  const { data, mutate } = useSWR<AccountsResponse>(enabled ? '/accounts' : null, fetcher);
  return { accounts: (data?.accounts ?? []).filter((account) => account.active), all: data?.accounts ?? [], mapping: data?.mapping, reload: mutate };
}

/** Where money paid out comes from: an account, the open till, or nowhere tracked. */
export type Source = { accountId?: string; fromDrawer?: boolean };
export const sourceOf = (value: string): Source => (value === 'drawer' ? { fromDrawer: true } : value ? { accountId: value } : {});

export function SourceSelect({ value, onChange, drawer = true }: { value: string; onChange: (value: string) => void; drawer?: boolean }) {
  const { accounts } = useAccounts();
  return (
    <Select value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">من غير تسجيل على حساب</option>
      {drawer && <option value="drawer">درج الكاشير (الوردية المفتوحة)</option>}
      {accounts.map((account) => (
        <option key={account.id} value={account.id}>
          {account.name} ({accountTypeLabels[account.type]}){account.balance !== null ? ` — ${egp(account.balance)}` : ''}
        </option>
      ))}
    </Select>
  );
}
