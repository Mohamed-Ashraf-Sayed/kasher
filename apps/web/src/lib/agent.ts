/**
 * The print helper: a small program on the till's own computer that prints on a Windows printer by its name, as raw bytes.
 * With it the browser's print dialog and the driver's page setup are out of the way: the receipt is cut after its last
 * line, the drawer opens, and the sticker size comes from this system.
 *
 * The helper calls the server, and so do the screens: a browser may not list a computer's printers, nor talk to a program
 * on the same computer from a page opened by network address.
 */
import { API_URL, api, ApiError } from './api';
import { newId } from './format';

const KEY = 'fero.agent';

/** This device's helper key: made once, written into the helper it downloads, and kept in this browser. */
export function agentKey() {
  let key = localStorage.getItem(KEY);
  if (!key || !/^[a-f0-9]{32}$/.test(key)) {
    key = newId().replace(/-/g, '');
    localStorage.setItem(KEY, key);
  }
  return key;
}

export interface AgentState {
  computer: string;
  printers: string[];
}

/** The printers Windows has on this computer, or null when its helper is not running. */
export async function agentPrinters(): Promise<AgentState | null> {
  try {
    const state = await api<AgentState & { online: boolean }>(`/print-agent/${agentKey()}`);
    return state.online ? { computer: state.computer, printers: state.printers } : null;
  } catch {
    return null;
  }
}

function base64(bytes: Uint8Array) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/** Send a finished job to the named printer. Throws with a message for the cashier when it does not come out. */
export async function agentPrint(printer: string, bytes: Uint8Array) {
  try {
    await api(`/print-agent/${agentKey()}/print`, { body: { printer, data: base64(bytes) } });
  } catch (failure) {
    throw new Error(failure instanceof ApiError ? failure.message : 'الطابعة لا ترد');
  }
}

/** The helper as a file to run on this computer. */
export const agentDownloadUrl = () => `${API_URL}/api/print-agent/helper.cmd?key=${agentKey()}`;

/** The same helper as one line for the Run box (Win+R), for a browser that refuses the file. */
export const agentCommand = () =>
  `powershell -ExecutionPolicy Bypass -Command "iex ((New-Object Net.WebClient).DownloadString('${API_URL}/api/print-agent/helper.ps1?key=${agentKey()}'))"`;
