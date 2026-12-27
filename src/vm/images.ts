import type { Costume } from '../model/types';

/** Decoded costumes, keyed by their data so edits and duplicates just work. */
const cache = new Map<string, HTMLImageElement>();

export const svgUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
export const costumeUrl = (c: Pick<Costume, 'format' | 'data'>): string =>
  c.format === 'svg' ? svgUrl(c.data) : c.data;

/** The image if it has been decoded; otherwise starts decoding and returns null. */
export function costumeImage(c: Costume, onReady?: () => void): HTMLImageElement | null {
  let img = cache.get(c.data);
  if (!img) {
    img = new Image();
    img.src = costumeUrl(c);
    cache.set(c.data, img);
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  if (img.complete) return img.naturalWidth ? img : null;
  if (onReady) img.addEventListener('load', onReady, { once: true });
  return null;
}

/**
 * Whether the pixels of a picture stay sharp squares when it is drawn `times` as large as it is. Pixel art always
 * does, other pictures when they are enlarged, unless the settings want them `smooth`. Drawings have no pixels.
 */
export const staysSharp = (c: Pick<Costume, 'format' | 'pixel'>, times: number, smooth: boolean): boolean =>
  !!c.pixel || (!smooth && c.format !== 'svg' && times > 1.01);
