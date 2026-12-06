'use client';

import { useEffect, useRef } from 'react';
import { createScanReader, scannerSettings } from './devices';

const typingInto = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Take barcode scans wherever the cursor happens to be on this screen.
 * A scan made while typing in a field is left to that field; everything else
 * (the cursor on a button, or nowhere) reaches `onScan`.
 */
export function useScannerCapture(onScan: (code: string) => void, active = true) {
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    if (!active) return;
    const settings = scannerSettings();
    if (!settings.captureAnywhere) return;
    const reader = createScanReader(settings);
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || typingInto(event.target)) return;
      const code = reader({ key: event.key, at: event.timeStamp });
      if (code) {
        // Enter must not also press whichever button has the focus.
        event.preventDefault();
        handler.current(code);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);
}
