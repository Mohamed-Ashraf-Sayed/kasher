'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import type { ReceiptSale } from './receipt';
import type { StoreSettings } from '@/lib/types';
import { printReceipt, printerSettings, printRoll } from '@/lib/printer';
import { Button, useToast } from './ui';

/** Print only the receipt currently on screen. Reprints never submit a sale. */
export function ReceiptPrintButton({ sale, store, label, openDrawer = false, browserFallback = false }: {
  sale: ReceiptSale;
  store?: StoreSettings;
  label: string;
  openDrawer?: boolean;
  browserFallback?: boolean;
}) {
  const notify = useToast();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  async function print(fromKeyboard: boolean) {
    if (pending.current) return;
    const printer = printerSettings();
    if (!printer.enabled) return printRoll();
    const receipt = document.getElementById('receipt');
    pending.current = true;
    setBusy(true);
    try {
      await printReceipt(sale, store, !fromKeyboard && openDrawer && printer.openDrawer);
    } catch (error) {
      if (browserFallback && receipt?.isConnected) printRoll();
      else notify(error instanceof Error ? error.message : 'الطابعة لا ترد', 'error');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
    const modifier = event.ctrlKey || event.metaKey;
    const printKey = modifier ? event.code === 'KeyP' || event.key.toLowerCase() === 'p' : event.key === 'F8';
    if (!printKey || document.querySelectorAll('[role="dialog"]').length !== 1) return;
    event.preventDefault();
    if (!event.repeat) void print(true);
  });
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Button onClick={() => print(false)} busy={busy} aria-keyshortcuts="F8 Control+p Meta+p" title="F8 · Ctrl+P · ⌘P">
      <Printer className="size-4" aria-hidden />
      {label}
      <kbd dir="ltr" aria-hidden className="hidden rounded border border-current/30 px-1.5 text-xs sm:inline">F8</kbd>
    </Button>
  );
}
