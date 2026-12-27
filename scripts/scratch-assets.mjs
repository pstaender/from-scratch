// Fetches Scratch's own costumes, backdrops and sounds (about 46 MB) into public/scratch/. They are part of the
// repository, so this is only needed to update them: change the version below. Files already there are kept.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

// A fixed version, so everyone gets the same collection.
const INDEX = 'https://raw.githubusercontent.com/scratchfoundation/scratch-editor/f21bf7cd063d5c75c2f9172de9bd16e6f08d39c4/packages/scratch-gui/src/lib/libraries';
const FILES = 'https://cdn.assets.scratch.mit.edu/internalapi/asset';
const OUT = new URL('../public/scratch/', import.meta.url);

const get = async (url) => {
  for (let attempt = 1; ; attempt++)
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (attempt === 3) throw e;
    }
};

const files = new Set();
const file = (a) => {
  if (!/^[0-9a-f]{32}\.(svg|png|wav)$/.test(a.md5ext)) throw new Error(`Unexpected file name: ${a.md5ext}`);
  files.add(a.md5ext);
  return a.md5ext;
};
// Rotation centres are in picture pixels; the app counts in stage units.
const costume = (a) => ({ name: a.name, file: file(a), scale: a.bitmapResolution || 1, cx: a.rotationCenterX, cy: a.rotationCenterY });
const sound = (a) => ({ name: a.name, file: file(a), duration: a.sampleCount / a.rate });

const [sprites, costumes, backdrops, sounds] = await Promise.all(['sprites', 'costumes', 'backdrops', 'sounds'].map(async (n) => JSON.parse(await get(`${INDEX}/${n}.json`))));
const index = {
  sprites: sprites.map((s) => ({ name: s.name, costumes: s.costumes.map(costume), sounds: s.sounds.map(sound) })),
  costumes: costumes.map(costume),
  backdrops: backdrops.map(costume),
  sounds: sounds.map(sound),
};

await mkdir(OUT, { recursive: true });
const intact = (bytes, name) => createHash('md5').update(bytes).digest('hex') === name.slice(0, 32);
const todo = [...files];
let loaded = 0;
await Promise.all(
  Array.from({ length: 12 }, async () => {
    for (let name = todo.pop(); name; name = todo.pop()) {
      const path = new URL(name, OUT);
      const old = await readFile(path).catch(() => null);
      if (old && intact(old, name)) continue;
      const bytes = await get(`${FILES}/${name}/get/`);
      if (!intact(bytes, name)) throw new Error(`${name} arrived damaged`);
      await writeFile(path, bytes);
      loaded++;
    }
  }),
);
// Written last, so the index never names files that are missing.
const temp = new URL('index.json.part', OUT);
await writeFile(temp, JSON.stringify(index));
await rename(temp, new URL('index.json', OUT));
console.log(`${files.size} files in public/scratch/, ${loaded} of them new`);
