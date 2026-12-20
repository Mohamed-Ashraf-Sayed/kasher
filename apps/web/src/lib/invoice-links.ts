/** Only invoice identifiers travel in a QR. Sales data still requires a signed-in seller. */
export function invoiceLinks(seq: number, returnId: string, base: string) {
  const original = `${base}/sales?invoice=${seq}`;
  return { original, returned: `${original}&return=${encodeURIComponent(returnId)}` };
}

export function readInvoiceLink(value: string) {
  try {
    const url = new URL(value);
    const seq = url.searchParams.get('invoice') ?? '';
    const returnId = url.searchParams.get('return');
    if (!/\/sales\/?$/.test(url.pathname) || !/^[1-9]\d{0,9}$/.test(seq) || Number(seq) > 2147483647) return null;
    if (returnId !== null && !/^[\w-]{1,64}$/.test(returnId)) return null;
    return { seq: Number(seq), returnId };
  } catch {
    return null;
  }
}

export function rememberInvoice() {
  const target = readInvoiceLink(window.location.href);
  if (target) {
    const links = invoiceLinks(target.seq, target.returnId ?? '', '');
    sessionStorage.setItem('vero.invoice', target.returnId ? links.returned : links.original);
  }
}
