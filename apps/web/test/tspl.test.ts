import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bitmapRows, labelJob } from '../src/lib/tspl';

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

describe('TSPL sticker jobs', () => {
  it('leaves paper white where a bit is set and prints where it is clear', () => {
    // 10 dots wide, 1 row, dots at x=0 and x=9: 0b01111111, 0b10111111
    const dots = new Uint8Array(10);
    dots[0] = 1;
    dots[9] = 1;
    const { bytesPerRow, data } = bitmapRows({ width: 10, height: 1, dots });
    assert.equal(bytesPerRow, 2);
    assert.deepEqual([...data], [0x7f, 0xbf]);
  });

  it('sends the sticker size and gap with the job', () => {
    const job = text(labelJob({ width: 400, height: 200, dots: new Uint8Array(400 * 200) }, { width: 50, height: 25, gap: 3 }, 4));
    assert.ok(job.startsWith('SIZE 50 mm,25 mm\r\nGAP 3 mm,0 mm\r\nDIRECTION 1,0\r\n'));
    assert.ok(job.includes('\r\nCLS\r\nBITMAP 0,0,50,200,0,'));
    assert.ok(job.endsWith('\r\nPRINT 1,4\r\n'));
  });

  it('carries the whole picture between the header and the print command', () => {
    const image = { width: 16, height: 3, dots: new Uint8Array(48).fill(1) };
    const job = labelJob(image, { width: 2, height: 0.4, gap: 2.5, flip: true });
    const header = 'SIZE 2 mm,0.4 mm\r\nGAP 2.5 mm,0 mm\r\nDIRECTION 0,0\r\nREFERENCE 0,0\r\nSET TEAR ON\r\nCLS\r\nBITMAP 0,0,2,3,0,';
    assert.equal(text(job.slice(0, header.length)), header);
    assert.deepEqual([...job.slice(header.length, header.length + 6)], [0, 0, 0, 0, 0, 0]);
    assert.equal(text(job.slice(header.length + 6)), '\r\nPRINT 1,1\r\n');
  });
});
