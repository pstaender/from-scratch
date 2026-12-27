import { t } from '../i18n';
import { STAGE_H, STAGE_W, uid, type Costume, type Project, type Sound } from '../model/types';
import { importSb3, type Measure } from '../store/sb3';
import { writeSb3 } from '../store/sb3-write';
import { audioContext } from '../vm/audio';
import { costumeUrl } from '../vm/images';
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

export const asDataUrl = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result as string);
    r.onerror = () => fail(r.error ?? new Error(t('This file cannot be read.')));
    r.readAsDataURL(blob);
  });
const stem = (name: string): string => name.replace(/\.[^.]+$/, '') || 'file';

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

export async function readCostume(file: File): Promise<Costume> {
  const name = stem(file.name);
  if (file.type === 'image/svg+xml' || file.name.endsWith('.svg')) {
    const data = cleanSvg(await file.text());
    const { width, height } = await measure(data, 'svg');
    return { id: uid(), name, format: 'svg', data, width, height, cx: width / 2, cy: height / 2 };
  }
  // Photos are far larger than the stage; keep two pixels per stage unit.
  const bitmap = await createImageBitmap(file);
  const fit = Math.min(1, (STAGE_W * 2) / bitmap.width, (STAGE_H * 2) / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * fit));
  canvas.height = Math.max(1, Math.round(bitmap.height * fit));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const width = canvas.width / 2;
  const height = canvas.height / 2;
  return {
    id: uid(),
    name,
    format: 'png',
    data: canvas.toDataURL('image/png'),
    width,
    height,
    cx: width / 2,
    cy: height / 2,
  };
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

const fileName = (p: Project): string => p.name.replace(/[\\/:*?"<>|]/g, '_') || 'project';
export const exportSb3File = async (p: Project): Promise<void> =>
  download(`${fileName(p)}.sb3`, await writeSb3(p, measure), 'application/x.scratch.sb3');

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
