'use client';

import { useEffect, useState } from 'react';
import { choosePrinter, directPrintSupported, openDrawer, printReceipt, printerChosen, printerChosenSerial, printerSettings, savePrinterSettings, type PrinterSettings } from '@/lib/printer';
import { Badge, Button, Field, Panel, Select, useAction, useToast } from './ui';
import { useUser } from './shell';
import { AgentPrinterSelect, useAgentPrinters } from './agent-printer';

/** Per-device setup of the receipt printer and cash drawer. */
export function PrinterPanel() {
  const user = useUser();
  const notify = useToast();
  const { busy, run } = useAction();
  const [supported, setSupported] = useState(true);
  const [chosen, setChosen] = useState(false);
  const [settings, setSettings] = useState<PrinterSettings | null>(null);
  const agent = useAgentPrinters();

  useEffect(() => {
    setSupported(directPrintSupported());
    setSettings(printerSettings());
    printerChosen().then(setChosen);
  }, []);

  if (!settings) return null;
  const update = (patch: Partial<PrinterSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    savePrinterSettings(next);
  };

  /** A printer picked by name takes over from the serial port, and direct printing is switched on with it. */
  function pickWindowsPrinter(name: string) {
    update({ windowsPrinter: name, enabled: name ? true : settings!.enabled && chosen });
    if (name) setChosen(true);
    else printerChosenSerial().then(setChosen);
  }

  async function connect() {
    try {
      await choosePrinter();
      setChosen(true);
      update({ enabled: true });
      notify('اتوصّلت الطابعة على الجهاز ده');
    } catch {
      // The cashier closed the browser's device list without choosing.
    }
  }

  const testSale = {
    seq: 0,
    createdAt: new Date().toISOString(),
    items: [{ id: 't', name: 'قطعة تجربة', sku: '-', color: 'أسود', size: 'M', unitPrice: '100', listPrice: null, quantity: 1, returnedQty: 0 }],
    subtotal: '100',
    customerName: null,
    customerPhone: null,
    discount: '0',
    couponCode: null,
    exchangeCredit: '0',
    total: '100',
    vat: '0',
    paid: '100',
    paymentMethod: 'CASH' as const,
    cashier: { name: user.name },
  };

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
        <div>
          <h2 className="font-semibold">طابعة الإيصالات ودرج الكاشير</h2>
          <p className="text-sm text-muted">الإعداد ده للجهاز ده بس. من غيره الفاتورة بتتطبع من نافذة المتصفح.</p>
        </div>
        <Badge tone={chosen && settings.enabled ? 'ok' : 'neutral'}>{chosen && settings.enabled ? 'متوصّلة' : 'مش متوصّلة'}</Badge>
      </div>
      {(
        <div className="space-y-4 p-5">
          <AgentPrinterSelect label="طابعة الكاشير" value={settings.windowsPrinter} onChange={pickWindowsPrinter} printers={agent.printers} computer={agent.computer} refresh={agent.refresh} />
          <div className="flex flex-wrap items-end gap-3">
            {supported && !settings.windowsPrinter && (
              <Button variant="secondary" onClick={connect}>
                {chosen ? 'اختار منفذ COM تاني' : 'أو وصّلها بمنفذ COM'}
              </Button>
            )}
            <div className="w-36">
              <Field label="عرض الورق">
                <Select value={settings.paper} onChange={(event) => update({ paper: Number(event.target.value) as 58 | 80 })}>
                  <option value={80}>80 مم</option>
                  <option value={58}>58 مم</option>
                </Select>
              </Field>
            </div>
            <div className={settings.windowsPrinter ? 'hidden' : 'w-36'}>
              <Field label="سرعة المنفذ">
                <Select dir="ltr" value={settings.baudRate} onChange={(event) => update({ baudRate: Number(event.target.value) })}>
                  {[9600, 19200, 38400, 115200].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="w-36">
              <Field label="عدد النسخ">
                <Select value={settings.copies} onChange={(event) => update({ copies: Number(event.target.value) })}>
                  <option value={1}>نسخة واحدة</option>
                  <option value={2}>نسختين</option>
                  <option value={3}>3 نسخ</option>
                </Select>
              </Field>
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-5 accent-denim" checked={settings.enabled} disabled={!chosen} onChange={(event) => update({ enabled: event.target.checked })} />
            استخدم الطابعة دي بدل نافذة المتصفح
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-5 accent-denim" checked={settings.autoPrint} onChange={(event) => update({ autoPrint: event.target.checked })} />
            اطبع الفاتورة لوحدها بعد كل بيع
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-5 accent-denim" checked={settings.openDrawer} onChange={(event) => update({ openDrawer: event.target.checked })} />
            افتح الدرج مع فواتير الكاش
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-5 accent-denim" checked={settings.drawerOnCashIn} onChange={(event) => update({ drawerOnCashIn: event.target.checked })} />
            افتح الدرج مع كل إيداع نقدي (إيداع في الدرج، تحصيل من عميل، عربون حجز)
          </label>
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button busy={busy} disabled={!chosen} onClick={() => run(() => printReceipt(testSale, undefined, false), 'اتبعتت فاتورة التجربة للطابعة')}>
              اطبع تجربة
            </Button>
            <Button busy={busy} disabled={!chosen} onClick={() => run(() => openDrawer(), 'اتبعت أمر فتح الدرج')}>
              افتح الدرج
            </Button>
          </div>
          <p className="text-sm text-muted">الدرج لازم يكون متوصّل في الطابعة نفسها (مدخل RJ11). لو التجربة طلعت رموز غريبة، غيّر سرعة المنفذ.</p>
        </div>
      )}
    </Panel>
  );
}
