import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';

/**
 * The print helper's side of the API.
 *
 * A browser cannot list a computer's printers or print to one by name, and a page opened from a network address is not
 * allowed to talk to a program on the same computer either. So the helper on the till's computer calls this server:
 * it reports the printers Windows has, and waits here for jobs. The screens only ever talk to the server.
 *
 * A helper is known by a random key made on the till's browser and written into the helper it downloads; knowing the key
 * is what lets a signed-in screen print on that computer. Nothing is stored: a helper that is running re-announces itself
 * within seconds of a server restart.
 */
interface Job {
  id: string;
  printer: string;
  data: string;
}
interface Agent {
  computer: string;
  printers: string[];
  seenAt: number;
  queue: Job[];
  /** The helper's open request, answered the moment a job arrives. */
  deliver?: (job: Job | null) => void;
}

const agents = new Map<string, Agent>();
const waiting = new Map<string, (outcome: { ok: boolean; error?: string }) => void>();
const MAX_AGENTS = 200;
const POLL_MS = 25_000;
const ONLINE_MS = POLL_MS + 15_000;
const keyShape = z.string().regex(/^[a-f0-9]{32}$/);
const online = (agent: Agent | undefined) => Boolean(agent && Date.now() - agent.seenAt < ONLINE_MS);

/** Called by the helper, which has no account. */
export const printAgentHelperRouter = Router();

const base = (req: { protocol: string; get(name: string): string | undefined }) => process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`;

printAgentHelperRouter.get('/print-agent/helper.cmd', (req, res) => {
  const key = keyShape.parse(req.query.key);
  const url = `${base(req)}/api/print-agent/helper.ps1?key=${key}`;
  // Fetches the helper from the server each time it starts, so it is always the current one; retries until the server answers.
  const launcher = [
    '@echo off',
    'if not "%~1"=="min" (start "FERO STORE Print" /min "%~f0" min & exit /b)',
    'title FERO STORE Print',
    ':again',
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol='Tls12'; iex ((New-Object Net.WebClient).DownloadString('${url}'))"`,
    'timeout /t 15 /nobreak >nul',
    'goto again',
    '',
  ].join('\r\n');
  res.type('application/octet-stream').attachment('fero-print.cmd').send(launcher);
});

printAgentHelperRouter.get('/print-agent/helper.ps1', (req, res) => {
  const key = keyShape.parse(req.query.key);
  res.type('text/plain').send(HELPER.replace('__API__', `${base(req)}/api/print-agent`).replace('__KEY__', key).replace(/\r?\n/g, '\r\n'));
});

const pollBody = z.object({ key: keyShape, computer: z.string().max(80).default(''), printers: z.array(z.string().max(200)).max(60).default([]) });

printAgentHelperRouter.post('/print-agent/poll', async (req, res) => {
  const { key, computer, printers } = pollBody.parse(req.body);
  let agent = agents.get(key);
  if (!agent) {
    if (agents.size >= MAX_AGENTS) {
      for (const [stale, other] of agents) if (!online(other)) agents.delete(stale);
      if (agents.size >= MAX_AGENTS) throw new HttpError(503, 'too many print helpers');
    }
    agent = { computer, printers, seenAt: Date.now(), queue: [] };
    agents.set(key, agent);
  }
  Object.assign(agent, { computer, printers, seenAt: Date.now() });
  agent.deliver?.(null);
  const job =
    agent.queue.shift() ??
    (await new Promise<Job | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), POLL_MS);
      const settle = (next: Job | null) => {
        clearTimeout(timer);
        if (agent.deliver === settle) agent.deliver = undefined;
        resolve(next);
      };
      agent.deliver = settle;
      // The helper hung up (closed, or its computer went to sleep): stop waiting for it.
      res.on('close', () => agent.deliver === settle && settle(null));
    }));
  agent.seenAt = Date.now();
  if (!job) return void res.status(204).end();
  // The helper went away while this was on its way: keep the job for its next call.
  if (res.destroyed) return void agent.queue.unshift(job);
  res.json(job);
});

printAgentHelperRouter.post('/print-agent/done', (req, res) => {
  const { key, id, ok, error } = z.object({ key: keyShape, id: z.string().max(64), ok: z.boolean(), error: z.string().max(400).optional() }).parse(req.body);
  if (!agents.has(key)) throw new HttpError(404, 'unknown helper');
  waiting.get(id)?.({ ok, error });
  res.status(204).end();
});

/** Called by the screens. */
export const printAgentRouter = Router();
printAgentRouter.use('/print-agent', requireAuth);

printAgentRouter.get('/print-agent/:key', (req, res) => {
  const agent = agents.get(keyShape.parse(req.params.key));
  res.json(online(agent) ? { online: true, computer: agent!.computer, printers: agent!.printers } : { online: false, computer: '', printers: [] });
});

printAgentRouter.post('/print-agent/:key/print', async (req, res) => {
  const agent = agents.get(keyShape.parse(req.params.key));
  const { printer, data } = z.object({ printer: z.string().min(1).max(200), data: z.string().min(4).max(1_900_000).regex(/^[A-Za-z0-9+/]+=*$/) }).parse(req.body);
  if (!agent || !online(agent)) throw new HttpError(409, 'برنامج الطباعة غير متصل على هذا الجهاز');
  const job: Job = { id: crypto.randomUUID(), printer, data };
  const outcome = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'الطابعة لم ترد في الوقت المحدد' }), 20_000);
    waiting.set(job.id, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    if (agent.deliver) agent.deliver(job);
    else agent.queue.push(job);
  });
  waiting.delete(job.id);
  agent.queue = agent.queue.filter((queued) => queued.id !== job.id);
  if (!outcome.ok) throw new HttpError(502, `الطابعة «${printer}» لم تقبل الأمر${outcome.error ? `: ${outcome.error}` : ''}`);
  res.json({ ok: true });
});

/** The helper itself: PowerShell 5.1, as Windows ships it. Kept ASCII so it downloads the same everywhere. */
const HELPER = String.raw`$ErrorActionPreference = 'Stop'
$Api = '__API__'
$Key = '__KEY__'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

# One helper per computer.
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'FeroStorePrintHelper', [ref]$created)
if (-not $created) { Write-Host 'The print helper is already running on this computer.'; Start-Sleep -Seconds 3; exit }

# Start with Windows from now on.
if (-not $env:FERO_TEST_PRINTERS) {
  try {
    $startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'fero-print.cmd'
    $lines = @('@echo off', 'if not "%~1"=="min" (start "FERO STORE Print" /min "%~f0" min & exit /b)', 'title FERO STORE Print', ':again',
      ('powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=''Tls12''; iex ((New-Object Net.WebClient).DownloadString(''' + $Api + '/helper.ps1?key=' + $Key + '''))"'),
      'timeout /t 15 /nobreak >nul', 'goto again')
    [IO.File]::WriteAllLines($startup, $lines, [Text.Encoding]::ASCII)
  } catch { Write-Host "Could not add to Startup: $($_.Exception.Message)" }
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FeroRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string printer, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr handle, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr handle, byte[] bytes, int count, out int written);
  // The bytes go to the printer untouched (RAW): the driver's page size and orientation play no part.
  public static void Send(string printer, byte[] bytes) {
    IntPtr handle;
    if (!OpenPrinter(printer, out handle, IntPtr.Zero)) throw new Exception("printer not found: " + printer);
    try {
      DOCINFO info = new DOCINFO(); info.pDocName = "FERO STORE"; info.pDataType = "RAW";
      if (StartDocPrinter(handle, 1, info) == 0) throw new Exception("the printer refused the job (" + Marshal.GetLastWin32Error() + ")");
      try {
        StartPagePrinter(handle);
        int written;
        if (!WritePrinter(handle, bytes, bytes.Length, out written) || written != bytes.Length) throw new Exception("the job was cut short (" + Marshal.GetLastWin32Error() + ")");
        EndPagePrinter(handle);
      } finally { EndDocPrinter(handle); }
    } finally { ClosePrinter(handle); }
  }
}
'@

function Get-FeroPrinters {
  if ($env:FERO_TEST_PRINTERS) { return @($env:FERO_TEST_PRINTERS.Split('|')) }
  Add-Type -AssemblyName System.Drawing
  return @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [string]$_ })
}

# POST a JSON body; the answer's text, or $null when the server had nothing to say.
function Invoke-Fero([string]$Path, $Body, [int]$TimeoutMs) {
  $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $Body -Compress -Depth 4))
  $request = [System.Net.HttpWebRequest]::Create("$Api/$Path")
  $request.Method = 'POST'
  $request.ContentType = 'application/json; charset=utf-8'
  $request.Timeout = $TimeoutMs
  $request.ReadWriteTimeout = $TimeoutMs
  $request.ContentLength = $bytes.Length
  $stream = $request.GetRequestStream(); $stream.Write($bytes, 0, $bytes.Length); $stream.Close()
  $response = $request.GetResponse()
  try {
    if ([int]$response.StatusCode -eq 204) { return $null }
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), [Text.Encoding]::UTF8)
    return $reader.ReadToEnd()
  } finally { $response.Close() }
}

Write-Host 'FERO STORE print helper. Keep this window open (it can stay minimized).'
Write-Host "Server: $Api"
$connected = $false
while ($true) {
  try {
    $printers = Get-FeroPrinters
    $text = Invoke-Fero 'poll' @{ key = $Key; computer = [Environment]::MachineName; printers = @($printers) } 40000
    if (-not $connected) { $connected = $true; Write-Host ("Connected. Printers: " + ($printers -join ', ')) }
    if (-not $text) { continue }
    $job = ConvertFrom-Json $text
    $ok = $true; $problem = ''
    try {
      $bytes = [Convert]::FromBase64String($job.data)
      if ($env:FERO_TEST_PRINTERS) { [IO.File]::WriteAllBytes($env:FERO_TEST_OUT, $bytes) } else { [FeroRawPrint]::Send($job.printer, $bytes) }
      Write-Host ("{0:HH:mm:ss}  {1}  {2} bytes" -f (Get-Date), $job.printer, $bytes.Length)
    } catch { $ok = $false; $problem = $_.Exception.Message; Write-Host "Print failed: $problem" }
    Invoke-Fero 'done' @{ key = $Key; id = $job.id; ok = $ok; error = $problem } 15000 | Out-Null
  } catch {
    if ($connected) { Write-Host "Lost the server: $($_.Exception.Message)" }
    $connected = $false
    Start-Sleep -Seconds 5
  }
}
`;
