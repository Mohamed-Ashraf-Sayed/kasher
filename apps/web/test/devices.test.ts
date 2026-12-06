import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanScan, createScanReader, isScanEnd, labelDimensions, scannerDefaults } from '../src/lib/devices';

describe('scanner input', () => {
  const burst = (reader: ReturnType<typeof createScanReader>, text: string, end: string, gap: number) => {
    let at = 1000;
    let result: string | null = null;
    for (const key of [...text, end]) result = reader({ key, at: (at += gap) });
    return result;
  };

  it('reads a fast burst that ends with Enter as one code', () => {
    assert.equal(burst(createScanReader(scannerDefaults), '10030213', 'Enter', 8), '10030213');
  });

  it('ignores the same keys typed by hand', () => {
    assert.equal(burst(createScanReader(scannerDefaults), '10030213', 'Enter', 180), null);
  });

  it('ends on Tab only when the scanner is set to Tab', () => {
    assert.equal(burst(createScanReader(scannerDefaults), '10030213', 'Tab', 8), null);
    assert.equal(burst(createScanReader({ ...scannerDefaults, suffix: 'tab' }), '10030213', 'Tab', 8), '10030213');
    assert.equal(isScanEnd('Enter', { suffix: 'tab' }), true);
  });

  it('drops reads shorter than the minimum length', () => {
    assert.equal(burst(createScanReader({ ...scannerDefaults, minLength: 6 }), '1234', 'Enter', 8), null);
  });

  it('takes the configured extra characters off the code', () => {
    assert.equal(cleanScan(' ]C110030213\r ', { stripPrefix: ']C1', stripSuffix: '' }), '10030213');
    assert.equal(cleanScan('10030213#', { stripPrefix: '', stripSuffix: '#' }), '10030213');
    assert.equal(cleanScan('10030213', { stripPrefix: 'X', stripSuffix: 'Y' }), '10030213');
  });
});

describe('label size', () => {
  it('uses the preset, or the custom size kept within what a sticker printer takes', () => {
    assert.deepEqual(labelDimensions({ size: '40x25', width: 0, height: 0 }), { width: 40, height: 25 });
    assert.deepEqual(labelDimensions({ size: 'custom', width: 60, height: 40 }), { width: 60, height: 40 });
    assert.deepEqual(labelDimensions({ size: 'custom', width: 500, height: 1 }), { width: 110, height: 15 });
  });
});
