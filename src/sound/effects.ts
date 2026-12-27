/** Sound edits as plain functions on samples, so they can be tested without a browser. */
export type Samples = Float32Array;

export const slice = (s: Samples, a: number, b: number): Samples => s.slice(a, b);
export const splice = (s: Samples, a: number, b: number, middle: Samples = new Float32Array(0)): Samples => {
  const out = new Float32Array(a + middle.length + s.length - b);
  out.set(s.subarray(0, a));
  out.set(middle, a);
  out.set(s.subarray(b), a + middle.length);
  return out;
};
/** Plays `speed` times as fast; pitch moves with it. */
const resample = (s: Samples, speed: number): Samples =>
  Float32Array.from({ length: Math.max(1, Math.floor(s.length / speed)) }, (_, i) => {
    const at = i * speed;
    const k = Math.floor(at);
    const a = s[k] ?? 0;
    return a + ((s[k + 1] ?? a) - a) * (at - k);
  });
const gain = (s: Samples, f: (i: number, n: number) => number): Samples =>
  s.map((x, i) => Math.max(-1, Math.min(1, x * f(i, s.length))));

export const EFFECTS = {
  Faster: (s: Samples) => resample(s, 1.25),
  Slower: (s: Samples) => resample(s, 0.8),
  Louder: (s: Samples) => gain(s, () => 1.4),
  Softer: (s: Samples) => gain(s, () => 0.7),
  Mute: (s: Samples) => gain(s, () => 0),
  'Fade in': (s: Samples) => gain(s, (i, n) => i / n),
  'Fade out': (s: Samples) => gain(s, (i, n) => 1 - i / n),
  Reverse: (s: Samples) => s.slice().reverse(),
  /** Ring modulation: a low hum multiplied into the sound. */
  Robot: (s: Samples, rate: number) => gain(s, (i) => 1.3 * Math.sin((2 * Math.PI * 55 * i) / rate)),
  Echo: (s: Samples, rate: number) => {
    const gap = Math.round(rate * 0.18);
    const out = new Float32Array(s.length + gap * 3);
    for (let n = 0; n < 4; n++) s.forEach((x, i) => (out[i + gap * n]! += x * 0.5 ** n));
    return out.map((x) => Math.max(-1, Math.min(1, x)));
  },
} satisfies Record<string, (s: Samples, rate: number) => Samples>;
export type EffectName = keyof typeof EFFECTS;
