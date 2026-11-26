import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FEED_AND_CUT, INIT, OPEN_DRAWER, raster, receiptJob, toMono } from '../src/lib/escpos';

describe('ESC/POS encoding', () => {
  it('packs pixels into bytes, most significant bit first', () => {
    // 10 px wide, 1 row: dots at x=0 and x=9 → 0b10000000, 0b01000000
    const dots = new Uint8Array(10);
    dots[0] = 1;
    dots[9] = 1;
    const bytes = raster({ width: 10, height: 1, dots });
    assert.deepEqual([...bytes], [0x1d, 0x76, 0x30, 0, 2, 0, 1, 0, 0x80, 0x40]);
  });

  it('splits a tall image into bands with correct heights', () => {
    const bytes = raster({ width: 8, height: 5, dots: new Uint8Array(40).fill(1) }, 2);
    // Three bands: 2, 2 and 1 rows; each has an 8-byte header and 1 byte per row.
    assert.equal(bytes.length, (8 + 2) + (8 + 2) + (8 + 1));
    assert.deepEqual([bytes[6], bytes[16], bytes[26]], [2, 2, 1]);
    assert.equal(bytes[8], 0xff);
  });

  it('prints dark opaque pixels only', () => {
    const rgba = Uint8Array.of(0, 0, 0, 255, /* black */ 255, 255, 255, 255, /* white */ 0, 0, 0, 0 /* transparent */);
    assert.deepEqual([...toMono(rgba, 3, 1).dots], [1, 0, 0]);
  });

  it('builds a job: reset, optional drawer kick, picture, cut', () => {
    const image = { width: 8, height: 1, dots: new Uint8Array(8) };
    const plain = receiptJob(image);
    const withDrawer = receiptJob(image, { openDrawer: true });
    assert.deepEqual([...plain.subarray(0, 2)], [...INIT]);
    assert.deepEqual([...plain.subarray(-FEED_AND_CUT.length)], [...FEED_AND_CUT]);
    assert.equal(withDrawer.length, plain.length + OPEN_DRAWER.length);
    assert.deepEqual([...withDrawer.subarray(2, 2 + OPEN_DRAWER.length)], [...OPEN_DRAWER]);
  });
});
