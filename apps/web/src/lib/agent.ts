/**
 * The print helper: a small program on the till's own computer that sends a job to a Windows printer by its name,
 * as raw bytes. With it the browser's print dialog and the driver's page setup are out of the way: the receipt is cut
 * after its last line, the drawer opens, and the sticker size comes from this system.
 */
export const AGENT_URL = 'http://localhost:17777';

export interface AgentPrinters {
  printers: string[];
  default: string;
}

/** The printers installed on this computer, or null when the helper is not running here. */
export async function agentPrinters(): Promise<AgentPrinters | null> {
  try {
    const response = await fetch(`${AGENT_URL}/printers`, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<AgentPrinters>;
    return { printers: Array.isArray(body.printers) ? body.printers.filter((name) => typeof name === 'string') : [], default: body.default ?? '' };
  } catch {
    return null;
  }
}

/** Send a finished job to the named printer. */
export async function agentPrint(printer: string, bytes: Uint8Array) {
  let response: Response;
  try {
    response = await fetch(`${AGENT_URL}/print?printer=${encodeURIComponent(printer)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as BodyInit,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('برنامج الطباعة غير مشغَّل على هذا الجهاز');
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(response.status === 403 ? 'برنامج الطباعة مثبَّت لعنوان آخر، نزّله من جديد من هذه الشاشة' : `الطابعة «${printer}» لم تقبل الأمر${detail?.error ? `: ${detail.error}` : ''}`);
  }
}

/** The helper as a file to run on the till: the template, tied to the address this system is opened from. */
export async function downloadAgent() {
  const template = await (await fetch('/print-agent/fero-print.cmd.txt')).text();
  const script = template.replace('__ORIGINS__', window.location.origin).replace(/\r?\n/g, '\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([script], { type: 'application/octet-stream' }));
  link.download = 'fero-print.cmd';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
