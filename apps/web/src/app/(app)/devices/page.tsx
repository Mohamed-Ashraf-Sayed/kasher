'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { Lock, LockOpen, Printer, ScanBarcode } from 'lucide-react';
import { useUser } from '@/components/shell';
import { fetcher } from '@/lib/api';
import { num } from '@/lib/format';
import type { Product, Variant } from '@/lib/types';
import {
  SCANNER_KEY_GAP_MS,
  cleanScan,
  labelDefaults,
  labelDimensions,
  labelSettings,
  saveLabelSettings,
  saveScannerSettings,
  scannerDefaults,
  scannerSettings,
  type LabelSettings,
  type ScannerSettings,
} from '@/lib/devices';
import { Badge, Button, Field, Input, PageHeader, Panel, Select, Swatch, cx, useToast } from '@/components/ui';
import { PrinterPanel } from '@/components/printer-panel';
import { LabelSheet, LabelSizeSelect, TagLabel, usePrintLabels } from '@/components/labels';
import { AgentPrinterSelect, useAgentPrinters } from '@/components/agent-printer';

type Tab = 'receipt' | 'labels' | 'scanner';

const tabs: [Tab, string][] = [
  ['receipt', 'طابعة الكاشير'],
  ['labels', 'طابعة الملصقات'],
  ['scanner', 'الاسكنر'],
];

export default function DevicesPage() {
  const [tab, setTab] = useState<Tab>('receipt');
  return (
    <div className="px-4 pb-6 lg:px-0">
      <PageHeader title="الطابعات والاسكنر" description="الإعدادات دي بتتحفظ على الجهاز ده بس، فكل كمبيوتر في المحل بيتظبط على الأجهزة المتوصّلة بيه." />
      <div className="mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-line-strong bg-surface p-1" role="tablist">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cx(
              'flex h-8 shrink-0 items-center rounded-full px-3.5 text-[13.5px] font-medium whitespace-nowrap transition-colors',
              tab === value ? 'bg-denim text-white' : 'text-body hover:bg-hover',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'receipt' && <PrinterPanel />}
      {tab === 'labels' && <LabelSetup />}
      {tab === 'scanner' && <ScannerSetup />}
    </div>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-5 accent-denim" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {children}
    </label>
  );
}

const sampleProduct = { name: 'تيشيرت قطن بيزك', price: '320', modelCode: 'VR-1003' };
const sampleVariant = { barcode: '10030213', sku: 'VR-1003-02-M', color: 'أبيض', size: 'M', price: null };

/**
 * A millimetre field that can be cleared and retyped: the text is the cashier's own while they type,
 * and the setting follows whenever it reads as a number within range. Leaving the field puts back the value in use.
 */
function MmInput({ value, min, max, onCommit }: { value: number; min: number; max: number; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(String(value));
  }, [value, editing]);
  return (
    <Input
      dir="ltr"
      inputMode="decimal"
      value={text}
      onFocus={(event) => {
        setEditing(true);
        event.target.select();
      }}
      onChange={(event) => {
        // Arabic digits and the Arabic decimal comma are typed on this keyboard too.
        const typed = event.target.value.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[٫,]/g, '.').replace(/[^\d.-]/g, '');
        setText(typed);
        const number = Number(typed);
        if (typed !== '' && Number.isFinite(number) && number >= min && number <= max) onCommit(number);
      }}
      onBlur={() => setEditing(false)}
    />
  );
}

function LabelSetup() {
  const [settings, setSettings] = useState<LabelSettings | null>(null);
  useEffect(() => setSettings(labelSettings()), []);
  const agent = useAgentPrinters();
  const printer = usePrintLabels();
  const user = useUser();
  const notify = useToast();
  if (!settings) return null;
  const locked = settings.locked;
  const mayUnlock = user.role === 'ADMIN' || user.role === 'MANAGER';
  const direct = Boolean(settings.printerName);

  const update = (patch: Partial<LabelSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveLabelSettings(next);
  };
  const { width, height } = labelDimensions(settings);

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
        <div>
          <h2 className="font-semibold">طابعة الملصقات (تيكت الباركود)</h2>
          <p className="text-sm text-muted">{direct ? 'التيكت يُرسل مباشرة إلى الطابعة المختارة، بالمقاس والفاصل المكتوبين هنا.' : 'التيكت بيتطبع من نافذة المتصفح على طابعة الاستيكر، بمقاس الصفحة هو مقاس التيكت نفسه.'}</p>
        </div>
        <div className="flex items-center gap-2">
          {locked && (
            <Badge tone="ok">
              <Lock className="size-3.5" aria-hidden /> الإعدادات مقفولة
            </Badge>
          )}
          <Badge tone="denim">
            <bdo dir="ltr" className="num">{`${width} × ${height}`}</bdo> مم
          </Badge>
        </div>
      </div>

      <div className="grid gap-6 p-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          {/* Locked: every field below is read-only, on this screen and on the model's print dialog. */}
          <fieldset disabled={locked} className={cx('min-w-0 space-y-5', locked && 'opacity-70')}>
          <AgentPrinterSelect label="طابعة الملصقات" value={settings.printerName} onChange={(printerName) => update({ printerName })} printers={agent.printers} computer={agent.computer} refresh={agent.refresh} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="مقاس التيكت">
              <LabelSizeSelect settings={settings} onChange={update} />
            </Field>
            {/* Typing a number makes the size the shop's own, whatever the list said. */}
            <Field label="العرض (مم)">
              <MmInput min={20} max={110} value={settings.size === 'custom' ? settings.width : width} onCommit={(value) => update({ size: 'custom', width: value, height })} />
            </Field>
            <Field label="الارتفاع (مم)">
              <MmInput min={15} max={80} value={settings.size === 'custom' ? settings.height : height} onCommit={(value) => update({ size: 'custom', height: value, width })} />
            </Field>
          </div>

          <Field label="تدوير التيكت في الطباعة" hint="لو التيكت طالع نايم على جنبه أو ممتد على تيكتين، جرّب التدوير لليمين ثم للشمال.">
            <Select value={settings.turn} onChange={(event) => update({ turn: event.target.value as LabelSettings['turn'] })}>
              <option value="wide">بدون تدوير</option>
              <option value="right">تدوير لليمين 90°</option>
              <option value="left">تدوير للشمال 90°</option>
              <option value="flip">مقلوب 180°</option>
            </Select>
          </Field>
          {direct ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="الفاصل بين التيكتين (مم)" hint="الورق الأصفر الظاهر بين كل تيكت والتالي.">
                <MmInput min={0} max={10} value={settings.gap} onCommit={(value) => update({ gap: value })} />
              </Field>
              <div className="flex items-center sm:col-span-2">
                <Check checked={settings.flip} onChange={(flip) => update({ flip })}>اقلب الطباعة 180° (لو التيكت طالع مقلوب)</Check>
              </div>
            </div>
          ) : (
          <Field
            label="مقاس الورق في الطباعة"
            hint="لو التيكت بيطلع مقلوب أو على ورقتين، سيبه «من تعريف الطابعة» وعرّف مقاس التيكت في تعريف الطابعة نفسه، واختار في نافذة الطباعة التخطيط «عمودي»."
          >
            <Select value={settings.pageFrom} onChange={(event) => update({ pageFrom: event.target.value as LabelSettings['pageFrom'] })}>
              <option value="printer">من تعريف الطابعة</option>
              <option value="system">من السيستم</option>
            </Select>
          </Field>
          )}

          <div>
            <p className="mb-2 text-[13.5px] font-medium text-body">اللي بيتكتب على التيكت</p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Check checked={settings.showBrand} onChange={(showBrand) => update({ showBrand })}>اسم المحل</Check>
              <Check checked={settings.showPrice} onChange={(showPrice) => update({ showPrice })}>السعر</Check>
              <Check checked={settings.showName} onChange={(showName) => update({ showName })}>اسم الموديل</Check>
              <Check checked={settings.showColor} onChange={(showColor) => update({ showColor })}>اللون</Check>
            </div>
            <p className="mt-2 text-xs text-muted">المقاس والباركود ورقمه بيتطبعوا دايمًا.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="اسم المحل على التيكت">
              <Input maxLength={18} disabled={!settings.showBrand} value={settings.brand} onChange={(event) => update({ brand: event.target.value })} />
            </Field>
            <Field label="إزاحة يمين/شمال (مم)" hint="رقم موجب بيحرّك الطباعة لليمين.">
              <MmInput min={-5} max={5} value={settings.offsetX} onCommit={(value) => update({ offsetX: value })} />
            </Field>
            <Field label="إزاحة فوق/تحت (مم)" hint="رقم موجب بيحرّك الطباعة لتحت.">
              <MmInput min={-5} max={5} value={settings.offsetY} onCommit={(value) => update({ offsetY: value })} />
            </Field>
          </div>
          </fieldset>

          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="primary" busy={printer.busy} onClick={() => printer.print([{ product: sampleProduct, variant: sampleVariant, count: 1 }], settings)}>
              <Printer className="size-4" aria-hidden />
              اطبع تيكت تجربة
            </Button>
            {locked ? (
              <Button
                disabled={!mayUnlock}
                onClick={() => {
                  update({ locked: false });
                  notify('اتفتح القفل، تقدر تعدّل');
                }}
              >
                <LockOpen className="size-4" aria-hidden />
                افتح القفل للتعديل
              </Button>
            ) : (
              <>
                <Button
                  onClick={() => {
                    update({ locked: true });
                    notify('الإعدادات اتحفظت واتقفلت');
                  }}
                >
                  <Lock className="size-4" aria-hidden />
                  احفظ واقفل الإعدادات
                </Button>
                <Button variant="quiet" onClick={() => update(labelDefaults)}>
                  رجّع الإعدادات الأصلية
                </Button>
              </>
            )}
          </div>
          {locked && <p className="text-sm text-muted">{mayUnlock ? 'المقاسات والتدوير والإزاحة محفوظة ومقفولة على هذا الجهاز. افتح القفل لو محتاج تعدّل.' : 'الإعدادات مقفولة. صاحب المحل أو المدير هو من يفتح القفل.'}</p>}
          <div className="hidden">
          </div>
          {!direct && (
          <p className="text-sm text-muted">
            في نافذة الطباعة اختار طابعة الاستيكر وخلّي الهوامش «بدون» والمقياس 100%. لو الطباعة طالعة مزحزحة عن التيكت، ظبطها بالإزاحة واطبع تجربة تاني.
          </p>
          )}
        </div>

        <div>
          <p className="mb-2 text-[13.5px] font-medium text-body">شكل التيكت</p>
          <div className="flex min-h-56 items-center justify-center overflow-hidden rounded-tag bg-canvas px-4 py-8">
            <div className="shadow-lift" style={{ zoom: Math.min(1.5, 62 / width) }}>
              <TagLabel product={sampleProduct} variant={sampleVariant} settings={settings} />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">ده مثال. التيكت الفعلي بيتطبع من شاشة الموديل ← «تيكت الباركود».</p>
        </div>
      </div>

      <LabelSheet settings={settings}>
        <TagLabel product={sampleProduct} variant={sampleVariant} settings={settings} />
      </LabelSheet>
    </Panel>
  );
}

interface Reading {
  raw: string;
  code: string;
  end: 'Enter' | 'Tab';
  /** Average time between keys, in milliseconds. */
  gap: number;
}

function ScannerSetup() {
  const notify = useToast();
  const { data: products } = useSWR<Product[]>('/products', fetcher);
  const [settings, setSettings] = useState<ScannerSettings | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [typed, setTyped] = useState('');
  const strokes = useRef<number[]>([]);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => setSettings(scannerSettings()), []);
  if (!settings) return null;

  const update = (patch: Partial<ScannerSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveScannerSettings(next);
  };

  function finish(end: 'Enter' | 'Tab') {
    const times = strokes.current;
    const gap = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 0;
    setReading({ raw: typed, code: cleanScan(typed, settings!), end, gap });
    setTyped('');
    strokes.current = [];
  }

  let match: { product: Product; variant: Variant } | null = null;
  if (reading) {
    const wanted = reading.code.toLowerCase();
    for (const product of products ?? []) {
      const variant = product.variants.find((entry) => entry.barcode?.toLowerCase() === wanted || entry.sku.toLowerCase() === wanted);
      if (variant) match = { product, variant };
    }
  }
  const fromScanner = reading ? reading.raw.length >= 3 && reading.gap > 0 && reading.gap <= SCANNER_KEY_GAP_MS : false;
  const wrongEnd = reading ? (reading.end === 'Tab') !== (settings.suffix === 'tab') : false;
  const tooShort = reading ? reading.code.length < settings.minLength : false;

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-3">
        <div>
          <h2 className="font-semibold">تعريف الاسكنر</h2>
          <p className="text-sm text-muted">الاسكنر بيتوصّل USB وبيكتب الكود زي الكيبورد، فمش محتاج تعريف من ويندوز. هنا بتظبط السيستم على طريقة الاسكنر بتاعك وتجرّبه.</p>
        </div>
        <Badge tone={reading && fromScanner && !wrongEnd && !tooShort ? 'ok' : 'neutral'}>{reading && fromScanner && !wrongEnd && !tooShort ? 'الاسكنر شغال' : 'لسه متجرّبش'}</Badge>
      </div>

      <div className="grid gap-6 p-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="الاسكنر بينهي الكود بـ" hint="أغلب الأجهزة بتبعت Enter. لو بتاعك بيبعت Tab، التجربة هتقولك.">
              <Select value={settings.suffix} onChange={(event) => update({ suffix: event.target.value as ScannerSettings['suffix'] })}>
                <option value="enter">Enter</option>
                <option value="tab">Tab</option>
              </Select>
            </Field>
            <Field label="أقل طول للكود" hint="أي قراءة أقصر من كده بتتساب.">
              <Input type="number" dir="ltr" min={1} max={20} value={settings.minLength} onChange={(event) => update({ minLength: Math.min(20, Math.max(1, Number(event.target.value) || 1)) })} />
            </Field>
            <Field label="حروف زيادة قبل الكود" hint="لو الاسكنر بيضيف رمز في الأول، اكتبه هنا عشان يتشال.">
              <Input dir="ltr" maxLength={6} value={settings.stripPrefix} onChange={(event) => update({ stripPrefix: event.target.value })} />
            </Field>
            <Field label="حروف زيادة بعد الكود">
              <Input dir="ltr" maxLength={6} value={settings.stripSuffix} onChange={(event) => update({ stripSuffix: event.target.value })} />
            </Field>
          </div>
          <Check checked={settings.captureAnywhere} onChange={(captureAnywhere) => update({ captureAnywhere })}>
            في الكاشير: خد المسحة حتى لو المؤشر مش في خانة البحث
          </Check>
          <Button
            variant="quiet"
            onClick={() => {
              update(scannerDefaults);
              notify('رجعت الإعدادات الأصلية');
            }}
          >
            رجّع الإعدادات الأصلية
          </Button>
        </div>

        <div>
          <p className="mb-2 text-[13.5px] font-medium text-body">جرّب الاسكنر</p>
          <div className="relative">
            <ScanBarcode className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <input
              ref={box}
              dir="ltr"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Tab') {
                  if (!typed) return;
                  event.preventDefault();
                  finish(event.key);
                } else if (event.key.length === 1) {
                  if (!typed) strokes.current = [];
                  strokes.current.push(event.timeStamp);
                }
              }}
              aria-label="امسح أي باركود للتجربة"
              placeholder="دوس هنا وامسح أي تيكت"
              className="h-12 w-full rounded-[10px] border border-line-strong bg-surface pr-12 pl-4 text-right text-base placeholder:text-faint focus:border-denim focus:outline-none focus:ring-4 focus:ring-denim/10"
            />
          </div>

          <div className="mt-3 min-h-44 rounded-tag bg-canvas p-4" aria-live="polite">
            {!reading ? (
              <p className="text-sm text-muted">نتيجة القراءة هتظهر هنا: الكود، سرعة الاسكنر، والقطعة اللي عليها الباركود ده.</p>
            ) : (
              <>
                <p dir="ltr" className="num text-end text-[26px] leading-8 font-semibold tracking-wide text-ink">{reading.code || '—'}</p>
                <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <dt className="text-muted">الطول</dt>
                    <dd className="num font-medium">{num(reading.code.length)} حرف</dd>
                  </div>
                  <div>
                    <dt className="text-muted">انتهى بـ</dt>
                    <dd dir="ltr" className="text-end font-medium">{reading.end}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">بين كل حرف</dt>
                    <dd className="num font-medium">{reading.gap ? `${Math.round(reading.gap)} مللي ثانية` : '—'}</dd>
                  </div>
                </dl>

                <div className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-sm">
                  {match ? (
                    <>
                      <Swatch hex={match.variant.colorHex} />
                      <span className="min-w-0 flex-1 truncate font-medium">{match.product.name}</span>
                      <span className="text-muted">{match.variant.color}</span>
                      <span dir="ltr" className="num rounded-tag bg-surface px-1.5">{match.variant.size}</span>
                    </>
                  ) : (
                    <span className="text-muted">مفيش قطعة في السيستم بالكود ده.</span>
                  )}
                </div>

                <div className="mt-3 space-y-2 text-sm">
                  {!fromScanner && <p className="text-warn">القراءة دي شكلها مكتوبة باليد مش من الاسكنر. امسح تيكت بالجهاز.</p>}
                  {tooShort && <p className="text-warn">الكود أقصر من أقل طول محدد، فالكاشير هيسيبه.</p>}
                  {reading.raw !== reading.code && reading.code && <p className="text-muted">اتشالت الحروف الزيادة من <span dir="ltr" className="num">{reading.raw}</span>.</p>}
                  {wrongEnd && (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-warn">الاسكنر بينهي بـ {reading.end} والإعداد على حاجة تانية.</p>
                      <Button size="sm" onClick={() => update({ suffix: reading.end === 'Tab' ? 'tab' : 'enter' })}>
                        ظبطه على {reading.end}
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}
