'use client';

import { useState } from 'react';
import { daysAgoIso, todayIso } from '@/lib/format';
import { Button, Field, Input } from '@/components/ui';

const startOfMonth = () => `${todayIso().slice(0, 8)}01`;

/** A from/to period with quick presets, for reports. */
export function useRange() {
  const [from, setFrom] = useState(startOfMonth);
  const [to, setTo] = useState(todayIso);
  const presets: [string, () => void][] = [
    ['الشهر ده', () => (setFrom(startOfMonth()), setTo(todayIso()))],
    ['آخر 7 أيام', () => (setFrom(daysAgoIso(6)), setTo(todayIso()))],
    ['آخر 30 يوم', () => (setFrom(daysAgoIso(29)), setTo(todayIso()))],
  ];
  const picker = (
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
      <div className="flex gap-1">
        {presets.map(([label, apply]) => (
          <Button key={label} size="sm" variant="quiet" onClick={apply}>
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
  return { from, to, picker };
}

