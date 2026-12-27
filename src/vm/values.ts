import type { Scalar } from '../model/types';

/** Scratch's loose casting rules. */
export const toNum = (v: Scalar | undefined): number => {
  const n = Number(v ?? 0);
  return Number.isNaN(n) ? 0 : n;
};
/**
 * Typed numbers with a decimal comma: `0,1` becomes `0.1`. With both signs the last one is the decimal point
 * (`1.234,5` and `1,234.5`); a comma used several times separates thousands.
 */
export function decimalPoint(typed: string): string {
  const comma = typed.lastIndexOf(',');
  if (comma < 0) return typed;
  const isDecimal = comma > typed.lastIndexOf('.') && typed.indexOf(',') === comma;
  return isDecimal
    ? `${typed.slice(0, comma).replaceAll('.', '')}.${typed.slice(comma + 1)}`
    : typed.replaceAll(',', '');
}
export const toStr = (v: Scalar | undefined): string => String(v ?? '');
export const toBool = (v: Scalar | undefined): boolean =>
  typeof v === 'string' ? v !== '' && v !== '0' && v.toLowerCase() !== 'false' : Boolean(v);

const blank = (v: Scalar): boolean => typeof v === 'string' && v.trim() === '';

/** <0, 0 or >0. Numbers compare as numbers, everything else as text without regard to case. */
export function compare(a: Scalar, b: Scalar): number {
  const x = Number(a);
  const y = Number(b);
  if (blank(a) || blank(b) || Number.isNaN(x) || Number.isNaN(y)) {
    const s = toStr(a).toLowerCase();
    const t = toStr(b).toLowerCase();
    return s < t ? -1 : s > t ? 1 : 0;
  }
  return x === y ? 0 : x - y;
}

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
export const wrap = (n: number, lo: number, hi: number): number => {
  const range = hi - lo + 1;
  return n - Math.floor((n - lo) / range) * range;
};
export const wrapDirection = (d: number): number => (Number.isFinite(d) ? wrap(d, -179, 180) : 90);

export function pickRandom(a: Scalar, b: Scalar): number {
  const lo = Math.min(toNum(a), toNum(b));
  const hi = Math.max(toNum(a), toNum(b));
  const whole = (v: Scalar) => Number.isInteger(toNum(v)) && !(typeof v === 'string' && v.includes('.'));
  return whole(a) && whole(b) ? lo + Math.floor(Math.random() * (hi - lo + 1)) : lo + Math.random() * (hi - lo);
}

const rad = Math.PI / 180;
const tidy = (n: number): number => Number(n.toFixed(10));
export function mathop(op: string, n: number): number {
  switch (op) {
    case 'abs':
      return Math.abs(n);
    case 'floor':
      return Math.floor(n);
    case 'ceiling':
      return Math.ceil(n);
    case 'sqrt':
      return Math.sqrt(n);
    case 'sin':
      return tidy(Math.sin(n * rad));
    case 'cos':
      return tidy(Math.cos(n * rad));
    case 'tan': {
      const w = ((n % 360) + 360) % 360;
      return w === 90 ? Infinity : w === 270 ? -Infinity : tidy(Math.tan(n * rad));
    }
    case 'asin':
      return Math.asin(n) / rad;
    case 'acos':
      return Math.acos(n) / rad;
    case 'atan':
      return Math.atan(n) / rad;
    case 'ln':
      return Math.log(n);
    case 'log':
      return Math.log10(n);
    case 'e ^':
      return Math.exp(n);
    case '10 ^':
      return 10 ** n;
    default:
      return 0;
  }
}

/** 1-based list position, or 0 when out of range. Accepts "last", "random" / "any". */
export function listIndex(v: Scalar, length: number): number {
  if (v === 'last') return length;
  if (v === 'random' || v === 'any') return length ? 1 + Math.floor(Math.random() * length) : 0;
  const n = Math.floor(toNum(v));
  return n >= 1 && n <= length ? n : 0;
}

export type Rgb = [number, number, number];
export function parseColor(v: Scalar): Rgb {
  const s = toStr(v).trim();
  const hex = /^#([\da-f]{6})$/i.exec(s)?.[1] ?? /^#([\da-f]{3})$/i.exec(s)?.[1]?.replace(/./g, '$&$&');
  const n = hex ? parseInt(hex, 16) : Math.floor(toNum(v)) & 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** All three in 0..1. */
export function rgbToHsv([r, g, b]: Rgb): Rgb {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, max ? d / max : 0, max / 255];
}
export function hsvToRgb([h, s, v]: Rgb): Rgb {
  const f = (n: number): number => {
    const k = (n + h * 6) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}
export const toHex = (c: Rgb): string => `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
