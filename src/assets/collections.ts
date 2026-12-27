import forest from './backdrops/forest.png?no-inline';
import school from './backdrops/school.png?no-inline';
import space from './backdrops/space.png?no-inline';
import underwater from './backdrops/underwater.png?no-inline';
import waterfall from './backdrops/waterfall.png?no-inline';
import { newTarget } from '../model/factory';
import { STAGE_H, STAGE_W, uid, type Costume, type Sound, type Target } from '../model/types';
import { SOUND_LIBRARY, SOUND_RATE } from '../sound/library';
import { asDataUrl, cleanSvg, makeSound, measure } from '../ui/files';
import { svgUrl } from '../vm/images';
import { BACKDROP_LIBRARY, SPRITE_LIBRARY, artSvg, spriteCostume, type Art } from './library';

export interface Item<T> {
  name: string;
  /** Picture address; empty for sounds. */
  preview: string;
  make: () => Promise<T>;
}
export interface Assets {
  sprites: Item<Target>[];
  costumes: Item<Costume>[];
  backdrops: Item<Costume>[];
  sounds: Item<Sound>[];
}
export interface Collection {
  id: string;
  name: string;
  load: () => Promise<Assets>;
}

const somewhere = (): Partial<Target> => ({
  x: Math.round(Math.random() * 200 - 100),
  y: Math.round(Math.random() * 120 - 60),
});

// ---- drawn for this project, part of the code ----

const drawing = (a: Art): Item<Costume> => ({
  name: a.name,
  preview: svgUrl(artSvg(a)),
  make: () => Promise.resolve(spriteCostume(a)),
});

/**
 * Pixel art in its original size, at least as wide as the stage. Every pixel becomes a square of whole pixels, two per
 * stage unit, so it stays sharp and fills the stage. The top left part shows; the rest can be moved there.
 */
const PIXEL_BACKDROPS: [name: string, file: string][] = [
  ['Waterfall', waterfall],
  ['Forest', forest],
  ['School', school],
  ['Underwater', underwater],
  ['Space', space],
];
/** For the offline cache; they are too large to be part of the code. */
export const BACKDROP_FILES = PIXEL_BACKDROPS.map(([, file]) => new URL(file, location.href).href);

const pixelBackdrop = ([name, file]: [string, string]): Item<Costume> => ({
  name,
  preview: file,
  make: async () => {
    const img = new Image();
    img.src = file;
    await img.decode();
    const canvas = document.createElement('canvas');
    const pixel = Math.ceil((STAGE_H * 2) / img.naturalHeight);
    canvas.width = img.naturalWidth * pixel;
    canvas.height = img.naturalHeight * pixel;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return {
      id: uid(),
      name,
      format: 'png',
      data: canvas.toDataURL('image/png'),
      width: canvas.width / 2,
      height: canvas.height / 2,
      cx: STAGE_W / 2,
      cy: STAGE_H / 2,
      pixel,
    };
  },
});

const own = (): Assets => ({
  sprites: SPRITE_LIBRARY.map((s) => ({
    name: s.name,
    preview: svgUrl(artSvg(s.costumes[0]!)),
    make: () => Promise.resolve(newTarget(s.name, s.costumes.map(spriteCostume), somewhere())),
  })),
  costumes: SPRITE_LIBRARY.flatMap((s) => s.costumes).map(drawing),
  backdrops: [...BACKDROP_LIBRARY.map(drawing), ...PIXEL_BACKDROPS.map(pixelBackdrop)],
  sounds: SOUND_LIBRARY.map((s) => ({
    name: s.name,
    preview: '',
    make: () => makeSound(s.name, s.make(), SOUND_RATE),
  })),
});

// ---- folders in public/ with an index.json, see scripts/scratch-assets.mjs ----

export interface CostumeEntry {
  name: string;
  file: string;
  scale: number;
  cx: number;
  cy: number;
}
export interface SoundEntry {
  name: string;
  file: string;
  duration: number;
}
export interface Index {
  sprites: { name: string; costumes: CostumeEntry[]; sounds: SoundEntry[] }[];
  costumes: CostumeEntry[];
  backdrops: CostumeEntry[];
  sounds: SoundEntry[];
}

const fetchOk = async (url: string): Promise<Response> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
};

async function costumeFrom(folder: string, e: CostumeEntry): Promise<Costume> {
  const format = e.file.endsWith('.svg') ? 'svg' : 'png';
  const res = await fetchOk(folder + e.file);
  const data = format === 'svg' ? cleanSvg(await res.text()) : await asDataUrl(await res.blob());
  const { width, height } = await measure(data, format);
  return {
    id: uid(),
    name: e.name,
    format,
    data,
    width: width / e.scale,
    height: height / e.scale,
    cx: e.cx / e.scale,
    cy: e.cy / e.scale,
  };
}
const soundFrom = async (folder: string, e: SoundEntry): Promise<Sound> => ({
  id: uid(),
  name: e.name,
  data: await asDataUrl(new Blob([await (await fetchOk(folder + e.file)).arrayBuffer()], { type: 'audio/wav' })),
  duration: e.duration,
});

/** Keeps the whole folder for offline use, once somebody looks into it. */
function keepOffline(urls: string[]): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.ready.then(({ active }) =>
    active?.postMessage({ type: 'precache', missing: true, urls }),
  );
}

async function folder(path: string): Promise<Assets> {
  const index = (await (await fetchOk(`${path}index.json`)).json()) as Index;
  const picture = (e: CostumeEntry): Item<Costume> => ({
    name: e.name,
    preview: path + e.file,
    make: () => costumeFrom(path, e),
  });
  const costumes = [...index.costumes, ...index.backdrops, ...index.sprites.flatMap((s) => s.costumes)];
  const sounds = [...index.sounds, ...index.sprites.flatMap((s) => s.sounds)];
  keepOffline([...new Set([...costumes, ...sounds].map((e) => new URL(path + e.file, location.href).href))]);
  return {
    sprites: index.sprites.map((s) => ({
      name: s.name,
      preview: path + s.costumes[0]!.file,
      make: async () => {
        const [looks, noises] = await Promise.all([
          Promise.all(s.costumes.map((c) => costumeFrom(path, c))),
          Promise.all(s.sounds.map((x) => soundFrom(path, x))),
        ]);
        return newTarget(s.name, looks, { sounds: noises, ...somewhere() });
      },
    })),
    costumes: index.costumes.map(picture),
    backdrops: index.backdrops.map(picture),
    sounds: index.sounds.map((e) => ({ name: e.name, preview: '', make: () => soundFrom(path, e) })),
  };
}

/** Loads once; a failure is forgotten, so the next look tries again. */
const once = (load: () => Promise<Assets>): (() => Promise<Assets>) => {
  let result: Promise<Assets> | null = null;
  return () =>
    (result ??= load().catch((e: unknown) => {
      result = null;
      throw e;
    }));
};

/** Shown in this order. A new group only needs an entry here. */
export const COLLECTIONS: Collection[] = [
  { id: 'default', name: 'Default', load: once(() => Promise.resolve(own())) },
  { id: 'scratch', name: 'Scratch', load: once(() => folder('./scratch/')) },
];
