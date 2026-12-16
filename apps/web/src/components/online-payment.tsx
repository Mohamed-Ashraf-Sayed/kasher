'use client';

import { useState } from 'react';
import { egp, newId } from '@/lib/format';
import { useAccounts } from './accounts';
import { useCan } from './shell';
import { Field, Input, Select } from './ui';

export interface OnlinePayment {
  operationId: string;
  source: string;
  reference?: string;
}

type Parcel = { codAmount: string; fee: string; deducted: string; remitted: string; settlementId: string | null };

export function carrierBalance(parcel?: Parcel | null) {
  if (!parcel || parcel.settlementId) return 0;
  return Math.max(0, Math.round((Number(parcel.codAmount) - Number(parcel.fee) - Number(parcel.deducted) - Number(parcel.remitted)) * 100) / 100);
}

/** Keep the same operation identifier if the response was lost and staff retry. */
export function useOnlinePayment(amount: number, carrierDue = 0, incoming = false) {
  const [operationId] = useState(newId);
  const [source, setSource] = useState('');
  const [reference, setReference] = useState('');
  const manager = useCan('treasury');
  const { accounts, mapping } = useAccounts(amount > 0);
  const eligible = accounts.filter(a => manager || (a.type === 'SAFE' && a.id === mapping?.safe));
  const insta = eligible.find(a => a.id === mapping?.INSTAPAY);
  const carrier = !incoming && manager && amount > 0 && carrierDue >= amount;
  const selected = source === 'CARRIER' ? carrier : source === 'INSTAPAY' ? !!insta : eligible.some(a => a.id === source);
  const payment = amount > 0 && selected ? { operationId, source, reference: reference.trim() || undefined } : undefined;
  const fields = amount > 0 && (
    <div className="mt-4 grid gap-3 rounded-tag border border-line bg-canvas p-3">
      <Field label={incoming ? 'إيداع التحصيل في' : 'مصدر رد المبلغ وتكلفة المرتجع'}
        hint={source === 'CARRIER' ? 'تقل مستحقات الشركة بدون سحب من الخزنة' : 'تسجيل محاسبي فقط، بدون تحويل فعلي'}>
        <Select value={selected ? source : ''} onChange={e => setSource(e.target.value)}>
          <option value="">اختار الحساب</option>
          {eligible.map(a => <option key={a.id} value={a.id}>{a.name}{a.balance !== null ? ' · ' + egp(a.balance) : ''}</option>)}
          {insta && <option value="INSTAPAY">إنستاباي · {insta.name}</option>}
          {carrier && <option value="CARRIER">من مستحقات شركة الشحن · {egp(carrierDue)}</option>}
        </Select>
      </Field>
      <Field label="مرجع التحويل أو الإيصال (اختياري)">
        <Input maxLength={80} value={reference} onChange={e => setReference(e.target.value)} />
      </Field>
      <div className="flex justify-between text-sm font-semibold">
        <span>{incoming ? 'إجمالي الإيداع' : 'إجمالي الخصم'}</span><span className="num">{egp(amount)}</span>
      </div>
    </div>
  );
  return { payment, fields, missing: amount > 0 && !payment };
}
