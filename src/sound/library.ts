/** Sounds made with arithmetic, so there are no recordings to license. */
const RATE = 22050;
type Wave = (t: number, length: number) => number;
const TAU = Math.PI * 2;
const render = (seconds: number, wave: Wave): Float32Array =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => wave(i / RATE, seconds));

/** Phase of a tone gliding from f0 to f1. */
const glide = (t: number, len: number, f0: number, f1: number): number =>
  TAU * (f0 * t + ((f1 - f0) * t * t) / (2 * len));
const decay = (t: number, speed: number): number => Math.min(1, t * 400) * Math.exp(-t * speed);
const note = (t: number, start: number, freq: number, speed = 7): number =>
  t < start ? 0 : Math.sin(TAU * freq * (t - start)) * decay(t - start, speed);

export const SOUND_RATE = RATE;
export const SOUND_LIBRARY: { name: string; make: () => Float32Array }[] = [
  { name: 'Blip', make: () => render(0.14, (t, n) => 0.7 * Math.sin(glide(t, n, 420, 900)) * decay(t, 22)) },
  {
    name: 'Chime',
    make: () => render(1.2, (t) => 0.35 * (note(t, 0, 660, 4) + note(t, 0.12, 990, 4) + note(t, 0.24, 1320, 4))),
  },
  { name: 'Coin Toss', make: () => render(0.5, (t) => 0.4 * (note(t, 0, 1180, 14) + note(t, 0.08, 1760, 8))) },
  { name: 'Drum', make: () => render(0.4, (t, n) => 0.9 * Math.sin(glide(t, n, 160, 45)) * decay(t, 10)) },
  { name: 'Shaker', make: () => render(0.18, (t) => 0.4 * (Math.random() * 2 - 1) * decay(t, 26)) },
  {
    name: 'Spring',
    make: () =>
      render(0.6, (t) => 0.5 * Math.sin(TAU * 260 * t + 9 * Math.sin(TAU * 11 * t) * Math.exp(-t * 4)) * decay(t, 6)),
  },
  { name: 'Zap', make: () => render(0.35, (t, n) => 0.35 * Math.sign(Math.sin(glide(t, n, 1500, 90))) * decay(t, 9)) },
  {
    name: 'Low Hum',
    make: () =>
      render(
        1.5,
        (t, n) => 0.4 * (Math.sin(TAU * 110 * t) + 0.5 * Math.sin(TAU * 165 * t)) * Math.sin((Math.PI * t) / n),
      ),
  },
];
