import { describe, expect, it } from 'vitest';
import {
  blockSize,
  clear,
  colorsOf,
  cut,
  ellipse,
  emptyGrid,
  hexColor,
  lighten,
  line,
  mirrorX,
  packColor,
  put,
  recolor,
  rectangle,
  reduce,
  region,
  settle,
  stretch,
  turn,
  type Grid,
} from '../src/paint/pixels';

const [R, B] = [packColor('#ff0000'), packColor('#0000ff')];
const from = (...rows: string[]): Grid => ({
  w: rows[0]!.length,
  h: rows.length,
  px: Uint32Array.from(rows.join(''), (c) => (c === 'r' ? R : c === 'b' ? B : 0)),
});
const show = (g: Grid) =>
  Array.from({ length: g.h }, (_, y) =>
    Array.from(g.px.slice(y * g.w, (y + 1) * g.w), (c) => (c === R ? 'r' : c === B ? 'b' : c ? '?' : '.')).join(''),
  );
const drawn = (w: number, h: number, draw: (plot: (x: number, y: number) => void) => void) => {
  const g = emptyGrid(w, h);
  draw((x, y) => (g.px[y * w + x] = R));
  return show(g);
};

describe('pixel art', () => {
  it('packs colours', () => {
    expect(hexColor(packColor('#12ab9f'))).toBe('#12ab9f');
    expect(hexColor(lighten(packColor('#804020'), 1))).toBe('#ffffff');
    expect(hexColor(lighten(packColor('#804020'), -0.5))).toBe('#402010');
    expect(lighten(0, 0.5)).toBe(0);
  });
  it('draws shapes', () => {
    expect(drawn(4, 3, (p) => line(0, 0, 3, 2, p))).toEqual(['r...', '.rr.', '...r']);
    expect(drawn(3, 3, (p) => line(1, 1, 1, 1, p))).toEqual(['...', '.r.', '...']);
    expect(drawn(4, 3, (p) => rectangle(3, 2, 0, 0, p))).toEqual(['rrrr', 'r..r', 'rrrr']);
    expect(drawn(5, 5, (p) => ellipse(0, 0, 4, 4, p))).toEqual(['.rrr.', 'r...r', 'r...r', 'r...r', '.rrr.']);
    expect(drawn(1, 3, (p) => ellipse(0, 0, 0, 2, p))).toEqual(['r', 'r', 'r']);
  });
  it('fills connected pixels only', () => {
    const g = from('r.r', 'rr.', '..r');
    expect(drawn(3, 3, (p) => region(g, 0, 0, p))).toEqual(['r..', 'rr.', '...']);
    expect(show(recolor(g, R, B))).toEqual(['b.b', 'bb.', '..b']);
  });
  it('turns, mirrors and moves pieces', () => {
    const g = from('rb.', '...');
    expect(show(turn(g))).toEqual(['.r', '.b', '..']);
    expect(show(mirrorX(g))).toEqual(['.br', '...']);
    const piece = cut(g, { x: 1, y: 0, w: 2, h: 1 });
    expect(show(put(clear(g, { x: 1, y: 0, w: 2, h: 1 }), piece, 2, 1))).toEqual(['r..', '..b']);
    // What is transparent in the piece covers nothing, and parts may lie outside.
    expect(show(put(from('rr'), from('.b'), 0, 0))).toEqual(['rb']);
    expect(show(put(from('rr'), from('bb'), -1, 0))).toEqual(['br']);
  });
  it('finds the pixels in an enlarged picture', () => {
    const small = from('rb.', '.r.', 'b..');
    const big = stretch(small, 24, 24);
    expect(blockSize(big)).toBe(8);
    expect(show(reduce(big, 3, 3))).toEqual(show(small));
    big.px[5] = B;
    expect(blockSize(big)).toBe(1);
  });
  it('reduces to the main colours, not to a mixture', () => {
    expect(show(reduce(from('rrrb', 'rrbb', '....', '.b..'), 2, 2))).toEqual(['rb', '..']);
  });
  it('gives nearly equal colours one value', () => {
    const near = packColor('#f80408');
    const g = { w: 4, h: 1, px: Uint32Array.of(R, R, near, B) };
    expect(show(settle(g))).toEqual(['rrrb']);
  });
  it('lists colours by frequency', () => {
    expect(colorsOf(from('rbb.'), 5)).toEqual(['#0000ff', '#ff0000']);
    expect(colorsOf(from('rbb.'), 1)).toEqual(['#0000ff']);
  });
});
