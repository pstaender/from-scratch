import { describe, expect, it } from 'vitest';
import { centered, filling, fitSize, moveTo, placeOf, resize, sizeOf, sizesOf } from '../src/paint/placing';

describe('placing backdrops', () => {
  it('fills the stage, whatever the shape', () => {
    expect(filling(540, 180)).toEqual({ left: -300, top: 0, width: 1080, height: 360 });
    expect(filling(100, 400)).toEqual({ left: 0, top: -780, width: 480, height: 1920 });
  });
  it('keeps the stage covered while a large picture moves', () => {
    const p = filling(540, 180);
    expect(moveTo(p, 50, 20)).toMatchObject({ left: 0, top: 0 });
    expect(moveTo(p, -9999, -5)).toMatchObject({ left: -600, top: 0 });
  });
  it('keeps a small picture inside', () => {
    const p = { left: 0, top: 0, width: 100, height: 50 };
    expect(moveTo(p, 900, -9)).toMatchObject({ left: 380, top: 0 });
    expect(centered(p)).toMatchObject({ left: 190, top: 155 });
  });
  it('scales around the middle of the stage', () => {
    const p = resize(filling(480, 360), 2);
    expect(p).toEqual({ left: -240, top: -180, width: 960, height: 720 });
    expect(sizeOf(p)).toBe(2);
    expect(resize(p, 1)).toEqual(filling(480, 360));
  });
  it('knows when all of it is visible', () => {
    const p = filling(540, 180);
    expect(resize(p, fitSize(p))).toMatchObject({ width: 480, height: 160 });
  });
  it('goes to a costume and back', () => {
    const p = filling(540, 180);
    expect(placeOf(sizesOf(p))).toEqual(p);
  });
});
