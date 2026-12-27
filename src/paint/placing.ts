import { STAGE_H, STAGE_W, type Costume } from '../model/types';

/** Where a backdrop lies on the stage, in stage units from the top left corner. */
export interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
}
type Sizes = Pick<Costume, 'width' | 'height' | 'cx' | 'cy'>;

/** Largest size, relative to filling the stage. */
export const MAX_SIZE = 3;

export const placeOf = (c: Sizes): Place => ({
  left: STAGE_W / 2 - c.cx,
  top: STAGE_H / 2 - c.cy,
  width: c.width,
  height: c.height,
});
export const sizesOf = (p: Place): Sizes => ({
  width: p.width,
  height: p.height,
  cx: STAGE_W / 2 - p.left,
  cy: STAGE_H / 2 - p.top,
});

/** 1 when the picture just fills the stage. */
export const sizeOf = (p: Place): number => Math.min(p.width / STAGE_W, p.height / STAGE_H);
/** The size at which all of the picture is visible. */
export const fitSize = (p: Place): number => sizeOf(p) / Math.max(p.width / STAGE_W, p.height / STAGE_H);

const between = (x: number, a: number, b: number) => Math.min(Math.max(x, Math.min(a, b)), Math.max(a, b));
/** Keeps a large picture over the whole stage and a small one inside it. */
export const moveTo = (p: Place, left: number, top: number): Place => ({
  ...p,
  left: between(left, 0, STAGE_W - p.width),
  top: between(top, 0, STAGE_H - p.height),
});
/** Changes the size; what is in the middle of the stage stays there. */
export function resize(p: Place, size: number): Place {
  const k = size / sizeOf(p);
  const [mx, my] = [STAGE_W / 2, STAGE_H / 2];
  return moveTo({ ...p, width: p.width * k, height: p.height * k }, mx - (mx - p.left) * k, my - (my - p.top) * k);
}
export const centered = (p: Place): Place => moveTo(p, (STAGE_W - p.width) / 2, (STAGE_H - p.height) / 2);
export const filling = (width: number, height: number): Place =>
  centered(resize({ left: 0, top: 0, width, height }, 1));
