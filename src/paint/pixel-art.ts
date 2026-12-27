import { STAGE_H, STAGE_W, uid, type Costume } from '../model/types';
import { imagePixels, redraw } from '../ui/files';
import { MAX_CELLS, blockSize, emptyGrid, gridOf, put, reduce, settle, stretch, type Grid } from './pixels';
import { BITMAP_SCALE, type Picture } from './shared';

/** A picture being edited pixel by pixel. */
export interface Art {
  grid: Grid;
  /** Image pixels per drawn pixel. */
  block: number;
  /** Stage units per drawn pixel. */
  unit: number;
  /** Rotation centre in drawn pixels. */
  cx: number;
  cy: number;
}
/** Longer side of a bitmap in pixels. */
export const MAX_SIDE = 4096;
export type Size = [w: number, h: number];

export const SPRITE_SIZES: Size[] = [8, 16, 24, 32, 48, 64, 128].map((n) => [n, n]);
/** All of them fill the stage with whole pixels. */
export const BACKDROP_SIZES: Size[] = [
  [48, 36],
  [96, 72],
  [120, 90],
  [160, 120],
  [240, 180],
];

const small = (g: Grid): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = g.w;
  c.height = g.h;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(g.px.slice().buffer), g.w, g.h), 0, 0);
  return c;
};
export { small as gridCanvas };

/** Enlarged in the file, so it is sharp everywhere, also in Scratch. */
export function pictureOf({ grid, block, unit, cx, cy }: Art): Picture {
  const c = document.createElement('canvas');
  c.width = grid.w * block;
  c.height = grid.h * block;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small(grid), 0, 0, c.width, c.height);
  return {
    format: 'png',
    data: c.toDataURL('image/png'),
    width: grid.w * unit,
    height: grid.h * unit,
    cx: cx * unit,
    cy: cy * unit,
    pixel: block,
  };
}
export async function artOf(c: Picture): Promise<Art> {
  const image = gridOf(await imagePixels(c.data));
  const block = c.pixel ?? 1;
  const grid = stretch(image, Math.max(1, Math.round(image.w / block)), Math.max(1, Math.round(image.h / block)));
  const unit = c.width / grid.w;
  return { grid, block, unit, cx: c.cx / unit, cy: c.cy / unit };
}

/** The size of drawn pixels if the picture already is pixel art, else null. */
export async function findPixels(c: Picture): Promise<number | null> {
  const image = gridOf(await imagePixels(c.data));
  const block = blockSize(image);
  const longest = Math.max(image.w, image.h) / block;
  // A single dot, such as an empty costume, says nothing.
  return longest > 1 && longest <= (block > 1 ? MAX_CELLS : 64) ? block : null;
}

const newArt = (w: number, h: number, isStage: boolean): Art => {
  const block = Math.max(
    1,
    isStage ? Math.ceil(Math.max((STAGE_W * 2) / w, (STAGE_H * 2) / h)) : Math.round(192 / Math.max(w, h)),
  );
  return { grid: emptyGrid(w, h), block, unit: block / 2, cx: w / 2, cy: h / 2 };
};
export const emptyPixelArt = (name: string, [w, h]: Size, isStage: boolean): Costume => ({
  id: uid(),
  name,
  ...pictureOf(newArt(w, h, isStage)),
});

/** Redraws a picture with the given number of pixels, as large on the stage as before. */
export async function toPixelArt(c: Picture, [w, h]: Size): Promise<Picture> {
  const image = gridOf(await imagePixels(c.data));
  const scale = Math.min(w / image.w, h / image.h);
  const [iw, ih] = [Math.max(1, Math.round(image.w * scale)), Math.max(1, Math.round(image.h * scale))];
  const [x, y] = [Math.floor((w - iw) / 2), Math.floor((h - ih) / 2)];
  const block = Math.max(1, Math.round((2 * c.width) / iw));
  const unit = block / 2;
  return pictureOf({
    grid: put(emptyGrid(w, h), settle(reduce(image, iw, ih)), x, y),
    block,
    unit,
    cx: x + (c.cx / c.width) * iw,
    cy: y + (c.cy / c.height) * ih,
  });
}
/** Gives a bitmap larger pixels. It keeps its place and, up to a pixel, its size on the stage. */
export async function withPixels(c: Picture, block: number): Promise<Picture> {
  if (block === 1) return c;
  const image = gridOf(await imagePixels(c.data));
  const [w, h] = [Math.ceil(image.w / block), Math.ceil(image.h / block)];
  const [x, y] = [Math.floor((w * block - image.w) / 2), Math.floor((h * block - image.h) / 2)];
  const all = put(emptyGrid(w * block, h * block), image, x, y);
  const perUnit = image.w / c.width;
  return pictureOf({
    grid: settle(reduce(all, w, h)),
    block,
    unit: block / perUnit,
    cx: (c.cx * perUnit + x) / block,
    cy: (c.cy * perUnit + y) / block,
  });
}
/**
 * Redraws a drawing with this many pixels per stage unit: as a smooth bitmap, or as pixel art when they are few.
 * `bitmap` is the drawing at the usual resolution, without the empty space around it.
 */
export async function withDensity(drawing: Picture, bitmap: Picture, density: number): Promise<Picture> {
  const k = Math.min(density, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const [w, h] = [Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k))];
  if (k >= BITMAP_SCALE || Math.max(w, h) > MAX_CELLS) return redraw(drawing, w, h, bitmap);
  return pictureOf({
    grid: settle(reduce(gridOf(await imagePixels(bitmap.data)), w, h)),
    block: Math.max(1, Math.round(BITMAP_SCALE / k)),
    unit: 1 / k,
    cx: bitmap.cx * k,
    cy: bitmap.cy * k,
  });
}
/** Another number of pixels: either more or less room around the picture, or the picture itself redrawn. */
export function resized(a: Art, [w, h]: Size, scale: boolean): Art {
  if (scale) {
    const k = a.grid.w / w;
    const block = Math.max(1, Math.round(a.block * k));
    return {
      grid: stretch(a.grid, w, h),
      block,
      unit: (a.unit / a.block) * block,
      cx: a.cx / k,
      cy: (a.cy * h) / a.grid.h,
    };
  }
  const [x, y] = [Math.floor((w - a.grid.w) / 2), Math.floor((h - a.grid.h) / 2)];
  return { ...a, grid: put(emptyGrid(w, h), a.grid, x, y), cx: a.cx + x, cy: a.cy + y };
}
