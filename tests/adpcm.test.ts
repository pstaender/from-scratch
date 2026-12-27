import { describe, expect, it } from 'vitest';
import { decodeAdpcm } from '../src/sound/adpcm';
import { encodeWav } from '../src/sound/wav';

/** One block: first sample 1000, step index 0, then the given code bytes. */
function file(bytes: number[]): ArrayBuffer {
  const align = 4 + bytes.length;
  const v = new DataView(new ArrayBuffer(48 + align));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  text(8, 'WAVEfmt ');
  v.setUint32(16, 20, true);
  v.setUint16(20, 17, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 22050, true);
  v.setUint16(32, align, true);
  text(40, 'data');
  v.setUint32(44, align, true);
  v.setInt16(48, 1000, true);
  bytes.forEach((b, i) => v.setUint8(52 + i, b));
  return v.buffer as ArrayBuffer;
}

describe('ADPCM', () => {
  it('follows the steps up and down, low half of each byte first', () => {
    // Code 7 adds 0+1+3+7 at step 7 and moves on 8 steps (to 16); code 15 takes away 2+4+8+16.
    const out = decodeAdpcm(file([0xf7]))!;
    expect(out.rate).toBe(22050);
    expect([...out.samples].map((x) => Math.round(x * 32768))).toEqual([1000, 1011, 981]);
  });
  it('leaves other files to the browser', () => {
    expect(decodeAdpcm(encodeWav(new Float32Array(10), 8000))).toBeNull();
    expect(decodeAdpcm(new ArrayBuffer(3))).toBeNull();
  });
});
