import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gifFrames, parsePiskel, pngParts } from '../src/paint/animation';

// A red block that moves three pixels a frame, and a blue dot that moves one.
const file = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));

describe('animated files', () => {
  it('reads every frame of a GIF', () => {
    const frames = [...gifFrames(file('walk.gif'))];
    expect(frames).toHaveLength(4);
    frames.forEach(({ width, height, data }, i) => {
      expect([width, height]).toEqual([16, 12]);
      const at = (x: number, y: number) => [...data.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
      expect(at(1 + i * 3, 2)).toEqual([255, 0, 0, 255]);
      expect(at(i, 11)).toEqual([0, 0, 255, 255]);
      // The frame before is gone.
      expect(at(i * 3, 2)[3]).toBe(0);
    });
  });
  it('survives broken GIFs', () => {
    const whole = file('walk.gif');
    for (let n = 0; n < whole.length; n++) expect([...gifFrames(whole.slice(0, n))].length).toBeLessThanOrEqual(4);
    expect([...gifFrames(new Uint8Array(20))]).toEqual([]);
  });
  it('takes animated PNGs apart into valid files', () => {
    const { width, height, parts } = pngParts(file('walk.png'))!;
    expect([width, height, parts.length]).toEqual([16, 12, 4]);
    for (const p of parts) {
      expect(p.x + p.w).toBeLessThanOrEqual(16);
      expect(p.y + p.h).toBeLessThanOrEqual(12);
      const view = new DataView(p.png.buffer);
      expect([view.getUint32(16), view.getUint32(20)]).toEqual([p.w, p.h]);
      const idat = Buffer.from(p.png).indexOf('IDAT');
      const data = p.png.slice(idat + 4, idat + 4 + view.getUint32(idat - 4));
      expect(inflateSync(data).length).toBeGreaterThan(p.h);
    }
  });
  it('reads Piskel files', () => {
    const source = new TextDecoder().decode(file('walk.piskel'));
    const p = parsePiskel(source)!;
    expect([p.width, p.height, p.layers.length]).toEqual([16, 12, 2]);
    // The last one is hidden.
    expect(p.frames).toEqual([0, 1, 2]);
    expect(p.layers[1]!.sheets.map((s) => s.layout)).toEqual([
      [[0], [1]],
      [[2], [3]],
    ]);
    expect(parsePiskel('{}')).toBeNull();
    expect(parsePiskel(source.replaceAll('data:image/png;base64,', 'https://example.com/'))).toBeNull();
  });
});
