'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { agentCommand, agentDownloadUrl, agentPrinters } from '@/lib/agent';
import { Badge, Button, Field, Select } from './ui';

/** Whether the print helper is running on this computer, and which printers it sees. Checked again on demand. */
export function useAgentPrinters() {
  const [printers, setPrinters] = useState<string[] | null | undefined>(undefined);
  const [computer, setComputer] = useState('');
  const check = useCallback(
    () =>
      agentPrinters().then((found) => {
        setPrinters(found ? found.printers : null);
        setComputer(found?.computer ?? '');
      }),
    [],
  );
  const refresh = useCallback(() => {
    setPrinters(undefined);
    check();
  }, [check]);
  // Checked again every few seconds, so the list fills in by itself once the helper starts.
  useEffect(() => {
    check();
    const timer = setInterval(check, 4000);
    return () => clearInterval(timer);
  }, [check]);
  return { printers, computer, refresh };
}

/**
 * Pick one of this computer's printers by name. The choice is kept on the device,
 * so it stays the same printer every day until someone changes it here.
 */
export function AgentPrinterSelect({ label, value, onChange, printers, computer, refresh }: { label: string; value: string; onChange: (name: string) => void; printers: string[] | null | undefined; computer?: string; refresh: () => void }) {
  const names = printers ?? [];
  // A saved printer stays selected even while the helper is off or the printer is unplugged.
  const options = value && !names.includes(value) ? [value, ...names] : names;
  // The shop chose to print through the browser's dialog: the helper's panel stays out of the way unless one is running here.
  if (!printers && !value) return null;
  return (
    <div className="rounded-tag border border-line bg-canvas/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">الطباعة المباشرة باسم الطابعة</p>
        <Badge tone={printers ? 'ok' : 'neutral'}>{printers === undefined ? 'جارٍ الفحص' : printers ? `برنامج الطباعة يعمل${computer ? ` (${computer})` : ''}` : 'برنامج الطباعة غير مشغَّل'}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label={label}>
            <Select dir="ltr" value={value} onChange={(event) => onChange(event.target.value)}>
              <option value="">{printers ? 'بدون (نافذة الطباعة في المتصفح)' : 'شغّل برنامج الطباعة لتظهر طابعات ويندوز'}</option>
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
        <a href={agentDownloadUrl()} download="fero-print.cmd" className="inline-flex h-10 items-center justify-center gap-2 rounded-tag border border-line bg-surface px-4 text-sm font-medium whitespace-nowrap transition-colors hover:bg-canvas">
          <Download className="size-4" aria-hidden />
          نزّل برنامج الطباعة
        </a>
      </div>
      {printers === null && (
        <div className="mt-3 space-y-2 text-sm text-muted">
          <p>
            القائمة تُقرأ من طابعات ويندوز على هذا الجهاز عن طريق برنامج الطباعة. نزّل الملف <bdo dir="ltr">fero-print.cmd</bdo> وشغّله مرة واحدة، وبعدها يعمل تلقائيًا مع كل تشغيل للجهاز، وتظهر الطابعات هنا خلال ثوانٍ.
          </p>
          <p>إذا رفض المتصفح تنزيل الملف: اضغط Win + R، الصق السطر التالي، ثم Enter.</p>
          <textarea readOnly dir="ltr" rows={3} onFocus={(event) => event.target.select()} value={agentCommand()} className="num w-full rounded-tag border border-line bg-surface p-2 text-xs" />
        </div>
      )}
    </div>
  );
}
