import { strToU8, zipSync } from 'fflate';
import { scriptsToSvg } from '../blocks/blockly/svg';
import { t, targetName } from '../i18n';
import { STAGE_H, STAGE_W, uid, type Costume, type Project, type Sound } from '../model/types';
import { importSb3, type Measure } from '../store/sb3';
import { writeSb3 } from '../store/sb3-write';
import { audioContext } from '../vm/audio';
import type { Picture } from '../paint/shared';
import { filling, sizesOf } from '../paint/placing';
import { costumeUrl, staysSharp } from '../vm/images';
import { useSettings } from '../store/settings';
import { encodeWav } from '../sound/wav';

export const pickFiles = (accept: string, multiple = false): Promise<File[]> =>
  new Promise((done) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => done([...(input.files ?? [])]);
    input.oncancel = () => done([]);
    input.click();
  });

export function download(name: string, data: BlobPart, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const measure: Measure = async (data, format) => {
  const img = new Image();
  img.src = costumeUrl({ data, format });
  try {
    await img.decode();
  } catch {
    return { width: 1, height: 1 };
  }
  return { width: img.naturalWidth || 1, height: img.naturalHeight || 1 };
};

export async function imagePixels(url: string): Promise<ImageData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Image pixels; what is drawn as one pixel counts as one. */
export async function imageSize(p: Picture): Promise<[w: number, h: number]> {
  const { width, height } = await measure(p.data, p.format);
  return [Math.round(width / (p.pixel ?? 1)), Math.round(height / (p.pixel ?? 1))];
}
export const asDataUrl = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result as string);
    r.onerror = () => fail(r.error ?? new Error(t('This file cannot be read.')));
    r.readAsDataURL(blob);
  });
export const stem = (name: string): string => name.replace(/\.[^.]+$/, '') || 'file';

/** Removes scripts and outside references from SVG files before they are kept. */
export function cleanSvg(source: string): string {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg')
    throw new Error(t('This SVG file cannot be read.'));
  for (const el of doc.querySelectorAll('script, foreignObject, iframe')) el.remove();
  for (const el of doc.querySelectorAll('*'))
    for (const a of [...el.attributes])
      if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !/^(#|data:image\/)/.test(a.value.trim())))
        el.removeAttributeNode(a);
  return new XMLSerializer().serializeToString(doc);
}

/** Gives a drawing another size, without touching what is in it. */
export function resizeSvg(c: Pick<Costume, 'data' | 'width' | 'height'>, width: number, height: number): string {
  const doc = new DOMParser().parseFromString(c.data, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${c.width} ${c.height}`);
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  return new XMLSerializer().serializeToString(doc);
}

/**
 * Draws a costume as a bitmap with this many pixels. On the stage it stays as large as it is.
 * With `part`, only the area that this picture of it shows.
 */
export async function redraw(c: Picture, width: number, height: number, part: Picture = c): Promise<Picture> {
  const [across, down] = [width / part.width, height / part.height];
  const [w, h] = [c.width * across, c.height * down];
  const img = new Image();
  img.src = costumeUrl(c.format === 'svg' ? { format: 'svg', data: resizeSvg(c, w, h) } : c);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = !staysSharp(c, w / img.naturalWidth, useSettings.getState().smooth);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (part.cx - c.cx) * across, (part.cy - c.cy) * down, w, h);
  return {
    format: 'png',
    data: canvas.toDataURL('image/png'),
    width: part.width,
    height: part.height,
    cx: part.cx,
    cy: part.cy,
    pixel: undefined,
  };
}

/** Backdrops fill the stage; what sticks out can be moved into view later. */
export async function readCostume(file: File, isBackdrop = false): Promise<Costume> {
  const name = stem(file.name);
  if (file.type === 'image/svg+xml' || file.name.endsWith('.svg')) {
    const data = cleanSvg(await file.text());
    const { width, height } = await measure(data, 'svg');
    if (isBackdrop) {
      const sizes = sizesOf(filling(width, height));
      const filled = resizeSvg({ data, width, height }, sizes.width, sizes.height);
      return { id: uid(), name, format: 'svg', data: filled, ...sizes };
    }
    return { id: uid(), name, format: 'svg', data, width, height, cx: width / 2, cy: height / 2 };
  }
  // Photos are far larger than the stage; keep two pixels per stage unit.
  const bitmap = await createImageBitmap(file);
  const [across, down] = [(STAGE_W * 2) / bitmap.width, (STAGE_H * 2) / bitmap.height];
  const fit = Math.min(1, isBackdrop ? Math.max(across, down) : Math.min(across, down));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * fit));
  canvas.height = Math.max(1, Math.round(bitmap.height * fit));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const width = canvas.width / 2;
  const height = canvas.height / 2;
  const sizes = isBackdrop ? sizesOf(filling(width, height)) : { width, height, cx: width / 2, cy: height / 2 };
  return { id: uid(), name, format: 'png', data: canvas.toDataURL('image/png'), ...sizes };
}

export async function readSound(file: File): Promise<Sound> {
  const buffer = await audioContext().decodeAudioData(await file.arrayBuffer());
  return makeSound(stem(file.name), mono(buffer), buffer.sampleRate);
}
export const mono = (b: AudioBuffer): Float32Array<ArrayBuffer> => {
  const out = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++)
    b.getChannelData(c).forEach((v, i) => (out[i]! += v / b.numberOfChannels));
  return out;
};
export const makeSound = async (name: string, samples: Float32Array, rate: number): Promise<Sound> => ({
  id: uid(),
  name,
  data: await asDataUrl(new Blob([encodeWav(samples, rate)], { type: 'audio/wav' })),
  duration: samples.length / rate,
});

// ---- whole projects ----

const FORMAT = 'from-scratch-project';

const safe = (name: string): string => name.trim().replace(/[\\/:*?"<>|]/g, '_');
const fileName = (p: Project): string => safe(p.name) || 'project';
/** Scratch only knows pictures with a whole number of pixels per stage unit, so others are redrawn. */
async function wholePixels(c: Costume): Promise<Costume> {
  if (c.format === 'svg') return c;
  const ratio = (await measure(c.data, 'png')).width / c.width;
  const whole = Math.round(ratio);
  if (whole >= 1 && Math.abs(ratio - whole) < 0.01) return c;
  const k = Math.max(2, whole);
  return { ...c, ...(await redraw(c, Math.round(c.width * k), Math.round(c.height * k))) };
}
export async function exportSb3File(p: Project): Promise<void> {
  const targets = await Promise.all(
    p.targets.map(async (t) => ({ ...t, costumes: await Promise.all(t.costumes.map(wholePixels)) })),
  );
  download(`${fileName(p)}.sb3`, await writeSb3({ ...p, targets }, measure), 'application/x.scratch.sb3');
}

/** One .svg file for each sprite with scripts; several are packed together, as browsers dislike many downloads at once. */
export async function exportSvgFiles(p: Project): Promise<boolean> {
  const files: Record<string, Uint8Array> = {};
  const taken: string[] = [];
  for (const target of p.targets.filter((x) => x.scripts.length)) {
    // Many systems do not tell upper and lower case apart in file names.
    const plain = safe(targetName(target)) || 'sprite';
    let name = plain;
    for (let n = 2; taken.includes(name.toLowerCase()); n++) name = `${plain} ${n}`;
    taken.push(name.toLowerCase());
    files[`${name}.svg`] = strToU8(await scriptsToSvg(target));
  }
  const all = Object.entries(files);
  if (!all.length) return false;
  if (all.length === 1) download(`${fileName(p)} - ${all[0]![0]}`, all[0]![1] as BlobPart, 'image/svg+xml');
  else download(`${fileName(p)} - ${t('Blocks')}.zip`, zipSync(files) as BlobPart, 'application/zip');
  return true;
}

export function exportProject(p: Project): void {
  download(`${fileName(p)}.fscratch`, JSON.stringify({ format: FORMAT, version: 1, project: p }), 'application/json');
}

export async function importProject(file: File): Promise<{ project: Project; warnings: string[] }> {
  if (/\.sb3$/i.test(file.name)) {
    const result = await importSb3(new Uint8Array(await file.arrayBuffer()), stem(file.name), measure);
    for (const t of result.project.targets)
      for (const c of t.costumes) if (c.format === 'svg') c.data = cleanSvg(c.data);
    return result;
  }
  if (/\.sb2?$/i.test(file.name))
    throw new Error(t('Files from Scratch 1 and 2 cannot be opened. Save the project as .sb3 in Scratch 3 first.'));
  let data: { format?: string; project?: Project };
  try {
    data = JSON.parse(await file.text()) as typeof data;
  } catch {
    throw new Error(t('This file is not a From Scratch project.'));
  }
  if (data.format !== FORMAT || !data.project?.targets?.[0]?.isStage)
    throw new Error(t('This file is not a From Scratch project.'));
  // A new id, so opening a file never replaces a saved project.
  return { project: { ...data.project, id: uid() }, warnings: [] };
}
