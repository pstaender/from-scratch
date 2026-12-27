/** The step sizes fixed by the IMA ADPCM format. */
const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
  1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
  7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const IMA = 17;

/** Decodes a mono IMA ADPCM WAV file. Returns null for any other kind of sound. */
export function decodeAdpcm(file: ArrayBuffer): { samples: Float32Array<ArrayBuffer>; rate: number } | null {
  const v = new DataView(file);
  const tag = (at: number): string =>
    String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  if (file.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let rate = 0;
  let align = 0;
  for (let at = 12; at + 8 <= file.byteLength;) {
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === 'fmt ') {
      if (v.getUint16(body, true) !== IMA || v.getUint16(body + 2, true) !== 1) return null;
      rate = v.getUint32(body + 4, true);
      align = v.getUint16(body + 12, true);
    } else if (tag(at) === 'data' && align > 4)
      return { rate, samples: blocks(v, body, Math.min(file.byteLength, body + size), align) };
    at = body + size + (size % 2);
  }
  return null;
}

function blocks(v: DataView, start: number, end: number, align: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.ceil((end - start) / align) * ((align - 4) * 2 + 1));
  let n = 0;
  for (let block = start; block + 4 <= end; block += align) {
    // Every block starts with one plain sample and the step to go on with.
    let sample = v.getInt16(block, true);
    let index = Math.min(88, v.getUint8(block + 2));
    out[n++] = sample / 32768;
    for (let i = block + 4; i < Math.min(end, block + align); i++) {
      const byte = v.getUint8(i);
      for (const code of [byte & 15, byte >> 4]) {
        const step = STEPS[index]!;
        const delta = (step >> 3) + (code & 1 ? step >> 2 : 0) + (code & 2 ? step >> 1 : 0) + (code & 4 ? step : 0);
        sample = Math.max(-32768, Math.min(32767, code & 8 ? sample - delta : sample + delta));
        index = Math.max(0, Math.min(88, index + INDEX[code & 7]!));
        out[n++] = sample / 32768;
      }
    }
  }
  return out.slice(0, n);
}
