'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { agentPrinters, downloadAgent } from '@/lib/agent';
import { Badge, Button, Field, Select } from './ui';

/** Whether the print helper is running on this computer, and which printers it sees. Checked again on demand. */
export function useAgentPrinters() {
  const [printers, setPrinters] = useState<string[] | null | undefined>(undefined);
  const refresh = useCallback(() => {
    setPrinters(undefined);
    agentPrinters().then((found) => setPrinters(found ? found.printers : null));
  }, []);
  useEffect(refresh, [refresh]);
  return { printers, refresh };
}

/**
 * Pick one of this computer's printers by name. The choice is kept on the device,
 * so it stays the same printer every day until someone changes it here.
 */
export function AgentPrinterSelect({ label, value, onChange, printers, refresh }: { label: string; value: string; onChange: (name: string) => void; printers: string[] | null | undefined; refresh: () => void }) {
  const names = printers ?? [];
  // A saved printer stays selected even while the helper is off or the printer is unplugged.
  const options = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <div className="rounded-tag border border-line bg-canvas/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">الطباعة المباشرة باسم الطابعة</p>
        <Badge tone={printers ? 'ok' : 'neutral'}>{printers === undefined ? 'جارٍ الفحص' : printers ? 'برنامج الطباعة يعمل' : 'برنامج الطباعة غير مشغَّل'}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label={label}>
            <Select dir="ltr" value={value} onChange={(event) => onChange(event.target.value)}>
              <option value="">بدون (نافذة الطباعة في المتصفح)</option>
              {options.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button onClick={refresh}>
          <RefreshCw className="size-4" aria-hidden />
          حدّث القائمة
        </Button>
        <Button onClick={() => downloadAgent()}>
          <Download className="size-4" aria-hidden />
          نزّل برنامج الطباعة
        </Button>
      </div>
      {printers === null && (
        <p className="mt-3 text-sm text-muted">
          نزّل الملف <bdo dir="ltr">fero-print.cmd</bdo> على هذا الجهاز وشغّله مرة واحدة (ويندوز). بعدها يعمل تلقائيًا مع كل تشغيل للجهاز، وتظهر هنا أسماء الطابعات المعرَّفة عليه.
        </p>
      )}
    </div>
  );
}
