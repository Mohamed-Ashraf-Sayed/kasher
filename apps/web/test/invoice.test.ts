import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceLinks, readInvoiceLink } from '../src/lib/invoice-links';
import { receiptTotals, type ReceiptSale } from '../src/components/receipt';

const entry = {
  id: 'ret01', amount: '70', method: 'CASH' as const, reason: null, pieces: 1,
  createdAt: '2026-12-16T12:05:00', items: [{ name: 'قميص', color: 'أزرق', size: 'M', quantity: 1, value: 70 }],
};
const sale: ReceiptSale = {
  seq: 37, createdAt: '2026-12-10T13:02:00', items: [], subtotal: '70', total: '70', paid: '70',
  vat: '0', discount: '0', paymentMethod: 'CASH', couponCode: null, exchangeCredit: '0',
  customerName: null, customerPhone: null, cashier: { name: 'test' },
};

test('separate invoice and transaction links work under the cashier subpath', () => {
  const base = 'https://example.org/cashier';
  const links = invoiceLinks(37, entry.id, base);
  assert.equal(links.original, base + '/sales?invoice=37');
  assert.deepEqual(readInvoiceLink(links.original), { seq: 37, returnId: null });
  assert.deepEqual(readInvoiceLink(links.returned), { seq: 37, returnId: entry.id });
  assert.notEqual(links.returned, invoiceLinks(37, 'ret02', base).returned);
  assert.equal(readInvoiceLink(links.original + '&return='), null);
  assert.equal(readInvoiceLink('F-00037'), null);
});

test('refund and exchange show actual purchase and return dates even on reprint', () => {
  const regular = receiptTotals(sale);
  assert.equal(regular.reference, null);
  assert.equal(regular.phone, '01006000675');
  assert.equal(regular.policy, 'الاستبدال والاسترجاع خلال 14 يومًا');
  const refund = receiptTotals({ ...sale, returnEntry: entry });
  const exchange = receiptTotals({ ...sale, seq: 38, createdAt: entry.createdAt, tookBack: {
    ...entry, sale: { id: 'original', seq: sale.seq, createdAt: sale.createdAt },
  } });
  for (const totals of [refund, exchange]) {
    assert.equal(totals.reference?.number, 'F-00037');
    assert.equal(totals.reference?.purchase, '10/12/2026');
    assert.equal(totals.reference?.date.stamp, '16/12/2026 12:05');
    assert.ok(totals.reference?.returned.endsWith('&return=ret01'));
  }
});
