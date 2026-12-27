import { t } from '../i18n';
import { STAGE_H, STAGE_W, uid, type Costume } from '../model/types';
import { readCostume, stem } from '../ui/files';
import { gifFrames, parsePiskel, pngParts } from './animation';
import { pictureOf } from './pixel-art';
import { MAX_CELLS, blockSize, gridOf, stretch } from './pixels';
import { filling, sizesOf } from './placing';

type Frames = AsyncGenerator<ImageData>;

function board(width: number, height: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c.getContext('2d', { willReadFrequently: true })!;
}
const whole = (ctx: CanvasRenderingContext2D) => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);

async function* fromGif(file: Uint8Array): Frames {
  for (const f of gifFrames(file)) yield new ImageData(f.data, f.width, f.height);
}
async function* fromPng({ width, height, parts }: NonNullable<ReturnType<typeof pngParts>>): Frames {
  const ctx = board(width, height);
  for (const p of parts) {
    const image = await createImageBitmap(new Blob([p.png], { type: 'image/png' }));
    const before = p.dispose === 2 ? whole(ctx) : null;
    if (p.replace) ctx.clearRect(p.x, p.y, p.w, p.h);
    ctx.drawImage(image, p.x, p.y);
    image.close();
    yield whole(ctx);
    if (before) ctx.putImageData(before, 0, 0);
    if (p.dispose === 1) ctx.clearRect(p.x, p.y, p.w, p.h);
  }
}
async function* fromPiskel({ width, height, layers, frames }: NonNullable<ReturnType<typeof parsePiskel>>): Frames {
  const images = new Map<string, HTMLImageElement>();
  for (const { sheets } of layers)
    for (const { png } of sheets) {
      const image = new Image();
      image.src = png;
      await image.decode();
      images.set(png, image);
    }
  const ctx = board(width, height);
  for (const n of frames) {
    ctx.clearRect(0, 0, width, height);
    for (const { opacity, sheets } of layers) {
      ctx.globalAlpha = opacity;
      for (const { png, layout } of sheets)
        layout.forEach((column, x) =>
          column.forEach(
            (i, y) =>
              i === n && ctx.drawImage(images.get(png)!, x * width, y * height, width, height, 0, 0, width, height),
          ),
        );
    }
    yield whole(ctx);
  }
}

/** All frames get the same scale and centre, so they fit on top of each other. */
async function costumesOf(name: string, frames: () => Frames, isBackdrop: boolean, art: boolean): Promise<Costume[]> {
  let block = 0;
  let count = 0;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let [w, h] = [1, 1];
  for await (const f of frames()) {
    [w, h] = [f.width, f.height];
    if (block !== 1) block = gcd(blockSize(gridOf(f)), block);
    count++;
  }
  if (!count) throw new Error(t('This file cannot be read.'));
  const names = (i: number) => (count > 1 ? `${name}-${i + 1}` : name);
  const longest = Math.max(w, h) / block;
  const costumes: Costume[] = [];
  if ((art && longest <= MAX_CELLS) || longest <= (block > 1 ? 256 : 64)) {
    // Small pictures would hardly be visible in their own size.
    const [cols, rows] = [w / block, h / block];
    const cells = isBackdrop
      ? Math.ceil(Math.max((STAGE_W * 2) / cols, (STAGE_H * 2) / rows))
      : Math.max(1, Math.round(192 / longest));
    const size = isBackdrop || art ? cells : Math.max(block, cells);
    for await (const f of frames())
      costumes.push({
        id: uid(),
        name: names(costumes.length),
        ...pictureOf({
          grid: stretch(gridOf(f), cols, rows),
          block: size,
          unit: size / 2,
          cx: cols / 2,
          cy: rows / 2,
        }),
      });
    return costumes;
  }
  // Two pixels per stage unit are enough, as with other pictures.
  const [across, down] = [(STAGE_W * 2) / w, (STAGE_H * 2) / h];
  const fit = Math.min(1, isBackdrop ? Math.max(across, down) : Math.min(across, down));
  const out = board(Math.max(1, Math.round(w * fit)), Math.max(1, Math.round(h * fit)));
  const { width, height } = out.canvas;
  const full = board(w, h);
  out.imageSmoothingQuality = 'high';
  const sizes = isBackdrop
    ? sizesOf(filling(width / 2, height / 2))
    : { width: width / 2, height: height / 2, cx: width / 4, cy: height / 4 };
  for await (const f of frames()) {
    full.putImageData(f, 0, 0);
    out.clearRect(0, 0, width, height);
    out.drawImage(full.canvas, 0, 0, width, height);
    const data = out.canvas.toDataURL('image/png');
    costumes.push({ id: uid(), name: names(costumes.length), format: 'png', data, ...sizes });
  }
  return costumes;
}

/** One costume, or one for each frame of an animated GIF, an animated PNG or a Piskel file. */
export async function readCostumes(file: File, isBackdrop = false): Promise<Costume[]> {
  const name = stem(file.name);
  if (/\.piskel$/i.test(file.name)) {
    const piskel = parsePiskel(await file.text());
    if (!piskel) throw new Error(t('This Piskel file cannot be read.'));
    return costumesOf(name, () => fromPiskel(piskel), isBackdrop, true);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const gif = gifFrames(bytes);
  // Pictures that do not move stay as they are.
  if (!gif.next().done && !gif.next().done) return costumesOf(name, () => fromGif(bytes), isBackdrop, false);
  const png = pngParts(bytes);
  if (png && png.parts.length > 1) return costumesOf(name, () => fromPng(png), isBackdrop, false);
  return [await readCostume(file, isBackdrop)];
}
