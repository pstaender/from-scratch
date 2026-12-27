/** Reads the pictures of animated files. Browsers show them, but not all can hand out the single frames. */

export interface RawFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** The complete picture at every step of a GIF. A file that breaks off gives the frames before that. */
export function* gifFrames(file: Uint8Array): Generator<RawFrame> {
  if (String.fromCharCode(...file.subarray(0, 3)) !== 'GIF') return;
  const word = (i: number) => file[i]! | (file[i + 1]! << 8);
  const [width, height] = [word(6), word(8)];
  if (!width || !height) return;
  let at = 13;
  const table = (flags: number) => {
    const size = flags & 0x80 ? 3 << ((flags & 7) + 1) : 0;
    at += size;
    return size ? file.subarray(at - size, at) : null;
  };
  /** The data blocks from here on, joined. */
  const blocks = () => {
    const parts: Uint8Array[] = [];
    while (at < file.length && file[at]) {
      parts.push(file.subarray(at + 1, at + 1 + file[at]!));
      at += file[at]! + 1;
    }
    at++;
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let n = 0;
    for (const p of parts) {
      all.set(p, n);
      n += p.length;
    }
    return all;
  };
  const common = table(file[10]!);
  const board = new Uint8ClampedArray(width * height * 4);
  let clear = -1;
  let dispose = 0;
  while (at < file.length) {
    const kind = file[at++];
    if (kind === 0x21) {
      const label = file[at++];
      const data = blocks();
      if (label === 0xf9) {
        clear = data[0]! & 1 ? data[3]! : -1;
        dispose = (data[0]! >> 2) & 7;
      }
      continue;
    }
    if (kind !== 0x2c || at + 9 > file.length) return;
    const [x0, y0, w, h] = [word(at), word(at + 2), word(at + 4), word(at + 6)];
    const flags = file[at + 8]!;
    at += 9;
    const colors = table(flags) ?? common;
    const bits = file[at++]!;
    const pixels = unpack(blocks(), bits, w * h);
    if (!colors || !pixels.length) return;
    const before = dispose === 3 ? board.slice() : null;
    // Interlaced pictures store every 8th row first.
    const rows = flags & 0x40 ? [0, 4, 2, 1].flatMap((from, i) => range(from, h, [8, 8, 4, 2][i]!)) : range(0, h, 1);
    rows.forEach((y, row) => {
      if (y + y0 >= height) return;
      for (let x = 0; x < w && x + x0 < width; x++) {
        const c = pixels[row * w + x];
        if (c === undefined || c === clear) continue;
        const to = ((y + y0) * width + x + x0) * 4;
        board[to] = colors[c * 3]!;
        board[to + 1] = colors[c * 3 + 1]!;
        board[to + 2] = colors[c * 3 + 2]!;
        board[to + 3] = 255;
      }
    });
    yield { width, height, data: board.slice() };
    if (before) board.set(before);
    if (dispose === 2)
      for (let y = y0; y < Math.min(height, y0 + h); y++)
        board.fill(0, (y * width + x0) * 4, (y * width + Math.min(width, x0 + w)) * 4);
    clear = -1;
    dispose = 0;
  }
}
const range = (from: number, to: number, step: number): number[] => {
  const all = [];
  for (let i = from; i < to; i += step) all.push(i);
  return all;
};

/** The LZW compression of GIF. */
function unpack(data: Uint8Array, bits: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  if (bits < 1 || bits > 11) return out.subarray(0, 0);
  const [reset, end] = [1 << bits, (1 << bits) + 1];
  /** Every code stands for an earlier one and one more pixel. */
  const prefix = new Uint16Array(4096);
  const last = new Uint8Array(4096);
  const length = new Uint16Array(4096).fill(1);
  for (let i = 0; i < reset; i++) last[i] = i;
  let [next, width, old, n] = [end + 1, bits + 1, -1, 0];
  let [buffer, have] = [0, 0];
  for (const byte of data) {
    buffer |= byte << have;
    have += 8;
    while (have >= width) {
      const code = buffer & ((1 << width) - 1);
      buffer >>>= width;
      have -= width;
      if (code === reset) {
        [next, width, old] = [end + 1, bits + 1, -1];
        continue;
      }
      if (code === end || code > next || (code === next && old < 0)) return out.subarray(0, n);
      if (old >= 0 && next < 4096) {
        prefix[next] = old;
        length[next] = length[old]! + 1;
        let first = code === next ? old : code;
        while (first > end) first = prefix[first]!;
        last[next] = first;
        next++;
        if (next === 1 << width && width < 12) width++;
      }
      const count = length[code]!;
      let c = code;
      for (let i = n + count - 1; i >= n; i--) {
        if (i < size) out[i] = last[c]!;
        c = prefix[c]!;
      }
      n += count;
      if (n >= size) return out;
      old = code;
    }
  }
  return out.subarray(0, n);
}

/** A part of an animated PNG as a file of its own, and how it goes onto the picture before. */
export interface PngPart {
  png: Uint8Array<ArrayBuffer>;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Afterwards: 0 leave it, 1 clear its area, 2 put back what was there. */
  dispose: number;
  /** Replaces what is below instead of covering it. */
  replace: boolean;
}

/** Null if it is not an animated PNG. */
export function pngParts(file: Uint8Array): { width: number; height: number; parts: PngPart[] } | null {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 33 || view.getUint32(0) !== 0x89504e47) return null;
  const header = file.subarray(16, 29);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  /** Palette, colour space and so on, which every part needs. */
  const shared: Uint8Array[] = [];
  const found: { control: DataView; data: Uint8Array[] }[] = [];
  let animated = false;
  let imageSeen = false;
  for (let at = 33; at + 12 <= file.length;) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    if (at + 12 + size > file.length) break;
    const data = file.subarray(at + 8, at + 8 + size);
    if (type === 'acTL') animated = true;
    else if (type === 'fcTL')
      found.push({ control: new DataView(file.buffer, file.byteOffset + at + 8, size), data: [] });
    else if (type === 'IDAT') {
      imageSeen = true;
      // Without a control chunk before it, the picture is only for programs that know no animation.
      found.at(-1)?.data.push(data);
    } else if (type === 'fdAT') found.at(-1)?.data.push(data.subarray(4));
    else if (type === 'IEND') break;
    else if (!imageSeen) shared.push(file.subarray(at, at + 12 + size));
    at += 12 + size;
  }
  const parts = found
    .filter((f) => f.data.length)
    .map(({ control, data }): PngPart => {
      const [w, h] = [control.getUint32(4), control.getUint32(8)];
      const own = header.slice();
      new DataView(own.buffer).setUint32(0, w);
      new DataView(own.buffer).setUint32(4, h);
      return {
        png: join([
          file.subarray(0, 8),
          chunk('IHDR', own),
          ...shared,
          ...data.map((d) => chunk('IDAT', d)),
          chunk('IEND', new Uint8Array(0)),
        ]),
        x: control.getUint32(12),
        y: control.getUint32(16),
        w,
        h,
        dispose: control.getUint8(24),
        replace: control.getUint8(25) === 0,
      };
    });
  return animated && parts.length ? { width, height, parts } : null;
}
const join = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let n = 0;
  for (const p of parts) {
    all.set(p, n);
    n += p.length;
  }
  return all;
};
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = -1;
  for (const b of out.subarray(4, 8 + data.length)) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(8 + data.length, ~crc >>> 0);
  return out;
}

export interface PiskelFile {
  width: number;
  height: number;
  /** From bottom to top. Each sheet holds the frames named in `layout`, by column and row. */
  layers: { opacity: number; sheets: { png: string; layout: number[][] }[] }[];
  /** The frames to show, in order. */
  frames: number[];
}
/** Null if it is not a file from Piskel, or from a version of long ago. */
export function parsePiskel(source: string): PiskelFile | null {
  interface Layer {
    opacity?: number;
    frameCount: number;
    base64PNG?: string;
    chunks?: { layout: number[][]; base64PNG: string }[];
  }
  try {
    const { modelVersion, piskel } = JSON.parse(source) as {
      modelVersion: number;
      piskel: { width: number; height: number; layers: string[]; hiddenFrames?: (number | string)[] };
    };
    if (modelVersion !== 2 || !(piskel.width > 0 && piskel.height > 0)) return null;
    const layers = piskel.layers.map((l) => JSON.parse(l) as Layer);
    const count = Math.max(...layers.map((l) => l.frameCount));
    const all = range(0, count, 1);
    // An empty text stands for no hidden frame.
    const hidden = new Set((piskel.hiddenFrames ?? []).filter((n) => n !== '').map(Number));
    const shown = all.filter((i) => !hidden.has(i));
    const sheets = (l: Layer) =>
      l.chunks?.map((c) => ({ png: c.base64PNG, layout: c.layout })) ??
      (l.base64PNG ? [{ png: l.base64PNG, layout: range(0, l.frameCount, 1).map((i) => [i]) }] : []);
    const result: PiskelFile = {
      width: piskel.width,
      height: piskel.height,
      layers: layers.map((l) => ({ opacity: l.opacity ?? 1, sheets: sheets(l) })),
      frames: shown.length ? shown : all,
    };
    // Pictures come from inside the file only.
    const inside = result.layers.every((l) => l.sheets.every((s) => s.png.startsWith('data:image/png;base64,')));
    return inside && count > 0 ? result : null;
  } catch {
    return null;
  }
}
