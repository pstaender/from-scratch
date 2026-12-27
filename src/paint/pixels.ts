/** A small picture. Colours are packed as in ImageData on little-endian machines; 0 is transparent. */
export interface Grid {
  w: number;
  h: number;
  px: Uint32Array;
}
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Plot = (x: number, y: number) => void;

export const MAX_CELLS = 1024;

export const emptyGrid = (w: number, h: number): Grid => ({ w, h, px: new Uint32Array(w * h) });
export const copyGrid = (g: Grid): Grid => ({ ...g, px: g.px.slice() });
export const gridOf = ({ width, height, data }: Pick<ImageData, 'width' | 'height' | 'data'>): Grid => {
  const px = new Uint32Array(new Uint8ClampedArray(data).buffer);
  // Invisible pixels may still carry a colour.
  px.forEach((c, i) => c >>> 24 || (px[i] = 0));
  return { w: width, h: height, px };
};

export const packColor = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  return (0xff000000 | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
};
export const hexColor = (c: number): string =>
  `#${(((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255)).toString(16).padStart(6, '0')}`;

export const inside = (g: Grid, x: number, y: number): boolean => x >= 0 && y >= 0 && x < g.w && y < g.h;
export const colorAt = (g: Grid, x: number, y: number): number => (inside(g, x, y) ? g.px[y * g.w + x]! : 0);

// ---- shapes: they only say which pixels belong to them ----

export function line(x0: number, y0: number, x1: number, y1: number, plot: Plot): void {
  const [dx, dy] = [Math.abs(x1 - x0), -Math.abs(y1 - y0)];
  const [sx, sy] = [Math.sign(x1 - x0), Math.sign(y1 - y0)];
  let e = dx + dy;
  for (let [x, y] = [x0, y0]; ;) {
    plot(x, y);
    if (x === x1 && y === y1) return;
    const twice = 2 * e;
    if (twice >= dy) {
      e += dy;
      x += sx;
    }
    if (twice <= dx) {
      e += dx;
      y += sy;
    }
  }
}
export function rectangle(x0: number, y0: number, x1: number, y1: number, plot: Plot): void {
  line(x0, y0, x1, y0, plot);
  line(x0, y1, x1, y1, plot);
  line(x0, y0, x0, y1, plot);
  line(x1, y0, x1, y1, plot);
}
/** The outline of the ellipse that fills the box between two corners. */
export function ellipse(ax: number, ay: number, bx: number, by: number, plot: Plot): void {
  const [x0, x1] = [Math.min(ax, bx), Math.max(ax, bx)];
  const [y0, y1] = [Math.min(ay, by), Math.max(ay, by)];
  const [cx, cy, rx, ry] = [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0 + 1) / 2, (y1 - y0 + 1) / 2];
  const within = (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (within(x, y) && !(within(x - 1, y) && within(x + 1, y) && within(x, y - 1) && within(x, y + 1))) plot(x, y);
}
/** The square a pen of this size covers. */
export function dab(x: number, y: number, size: number, plot: Plot): void {
  const from = Math.floor((size - 1) / 2);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) plot(x - from + i, y - from + j);
}
/** All connected pixels of the same colour. */
export function region(g: Grid, x: number, y: number, plot: Plot): void {
  if (!inside(g, x, y)) return;
  const from = colorAt(g, x, y);
  const seen = new Uint8Array(g.px.length);
  const todo = [[x, y] as const];
  for (let p = todo.pop(); p; p = todo.pop()) {
    const [a, b] = p;
    if (!inside(g, a, b) || seen[b * g.w + a] || g.px[b * g.w + a] !== from) continue;
    seen[b * g.w + a] = 1;
    plot(a, b);
    todo.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]);
  }
}

// ---- colours ----

/** `by` from -1 (black) to 1 (white). */
export function lighten(c: number, by: number): number {
  if (!(c >>> 24)) return c;
  const mix = (v: number) => Math.round(by > 0 ? v + (255 - v) * by : v * (1 + by));
  return ((c & 0xff000000) | (mix((c >> 16) & 255) << 16) | (mix((c >> 8) & 255) << 8) | mix(c & 255)) >>> 0;
}
/** Gives colours that hardly differ the most frequent one of them. */
export function settle(g: Grid, near = 40): Grid {
  const count = new Map<number, number>();
  for (const c of g.px) if (c) count.set(c, (count.get(c) ?? 0) + 1);
  const kept: number[] = [];
  const to = new Map<number, number>([[0, 0]]);
  const off = (a: number, b: number) =>
    [0, 8, 16].reduce((sum, bits) => sum + Math.abs(((a >> bits) & 255) - ((b >> bits) & 255)), 0);
  for (const [c] of [...count].sort((a, b) => b[1] - a[1])) {
    const same = kept.find((k) => off(k, c) <= near);
    if (same === undefined) kept.push(c);
    to.set(c, same ?? c);
  }
  return { ...g, px: g.px.map((c) => to.get(c)!) };
}
export const recolor = (g: Grid, from: number, to: number): Grid => ({
  ...g,
  px: g.px.map((c) => (c === from ? to : c)),
});
/** The colours of a picture, the most frequent first. */
export function colorsOf(g: Grid, max: number): string[] {
  const count = new Map<number, number>();
  for (const c of g.px) if (c) count.set(c, (count.get(c) ?? 0) + 1);
  const hex = [...count].sort((a, b) => b[1] - a[1]).map(([c]) => hexColor(c));
  return [...new Set(hex)].slice(0, max);
}

// ---- whole pictures ----

const build = (w: number, h: number, at: (x: number, y: number) => number): Grid => {
  const g = emptyGrid(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g.px[y * w + x] = at(x, y);
  return g;
};
export const mirrorX = (g: Grid): Grid => build(g.w, g.h, (x, y) => colorAt(g, g.w - 1 - x, y));
export const mirrorY = (g: Grid): Grid => build(g.w, g.h, (x, y) => colorAt(g, x, g.h - 1 - y));
/** A quarter turn clockwise. */
export const turn = (g: Grid): Grid => build(g.h, g.w, (x, y) => colorAt(g, y, g.h - 1 - x));
export const cut = (g: Grid, a: Area): Grid => build(a.w, a.h, (x, y) => colorAt(g, a.x + x, a.y + y));
/** Puts a piece on top; its transparent pixels cover nothing. */
export function put(g: Grid, piece: Grid, x: number, y: number): Grid {
  const out = copyGrid(g);
  for (let j = 0; j < piece.h; j++)
    for (let i = 0; i < piece.w; i++) {
      const c = piece.px[j * piece.w + i]!;
      if (c && inside(g, x + i, y + j)) out.px[(y + j) * g.w + x + i] = c;
    }
  return out;
}
export const clear = (g: Grid, a: Area): Grid =>
  build(g.w, g.h, (x, y) => (x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h ? 0 : colorAt(g, x, y)));
export const stretch = (g: Grid, w: number, h: number): Grid =>
  build(w, h, (x, y) => colorAt(g, Math.floor(((x + 0.5) * g.w) / w), Math.floor(((y + 0.5) * g.h) / h)));

// ---- from and to ordinary bitmaps ----

/** How many image pixels one drawn pixel is wide: the largest squares of a single colour that cover everything. */
export function blockSize(g: Grid): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let size = gcd(g.w, g.h);
  for (let y = 0; y < g.h && size > 1; y++)
    for (let x = 0; x < g.w && size > 1; x++) {
      const c = g.px[y * g.w + x];
      if (x && c !== g.px[y * g.w + x - 1]) size = gcd(size, x);
      if (y && c !== g.px[(y - 1) * g.w + x]) size = gcd(size, y);
    }
  return size;
}
/** Redraws a picture with few pixels. Each takes the main colour of its area, so edges stay clear. */
export function reduce(g: Grid, w: number, h: number): Grid {
  return build(w, h, (x, y) => {
    const [x0, y0] = [Math.floor((x * g.w) / w), Math.floor((y * g.h) / h)];
    const [x1, y1] = [
      Math.max(x0 + 1, Math.floor(((x + 1) * g.w) / w)),
      Math.max(y0 + 1, Math.floor(((y + 1) * g.h) / h)),
    ];
    const groups = new Map<number, [n: number, r: number, g: number, b: number]>();
    let clearOnes = 0;
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const c = colorAt(g, i, j);
        if (c >>> 24 < 128) {
          clearOnes++;
          continue;
        }
        const key = c & 0xe0e0e0;
        const s = groups.get(key) ?? [0, 0, 0, 0];
        groups.set(key, [s[0] + 1, s[1] + (c & 255), s[2] + ((c >> 8) & 255), s[3] + ((c >> 16) & 255)]);
      }
    if (clearOnes * 2 > (x1 - x0) * (y1 - y0)) return 0;
    let best: [number, number, number, number] = [0, 0, 0, 0];
    for (const s of groups.values()) if (s[0] > best[0]) best = s;
    const [n, r, gr, b] = best;
    return n ? (0xff000000 | (Math.round(b / n) << 16) | (Math.round(gr / n) << 8) | Math.round(r / n)) >>> 0 : 0;
  });
}
