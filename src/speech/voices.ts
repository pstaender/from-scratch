import type { PhononTTS } from 'phonon-tts';
import { create } from 'zustand';
import sizes from './sizes.json';

/**
 * The voices of "say … in a … voice". They are too large to come with the editor, so the first use downloads them
 * from our own site and keeps them in this browser. `useVoices` tells the page what is going on.
 */

export type Gender = 'male' | 'female';
export type Language = 'English' | 'German';

export type VoiceJob = { language: Language } & (
  | { kind: 'download'; loaded: number; total: number; cancel: () => void }
  | { kind: 'start' }
  | { kind: 'failed'; why: 'download' | 'start'; again: () => void }
);
export const useVoices = create<{ jobs: VoiceJob[] }>(() => ({ jobs: [] }));

const show = (language: Language, job: VoiceJob | null): void =>
  useVoices.setState(({ jobs }) => ({ jobs: [...jobs.filter((j) => j.language !== language), ...(job ? [job] : [])] }));
export const dismiss = (language: Language): void => show(language, null);

/** Goes up when `scripts/voices.mjs` makes different files. */
const CACHE = 'from-scratch-voices-1';
const FOLDER = { English: 'english', German: 'german' } as const;
const CODE = { English: 'en', German: 'de' } as const;

/** Not to be tried again before the next start of the project: a loop would ask for it over and over. */
const refused = new Set<Language>();
export function allowVoices(): void {
  refused.clear();
  for (const j of useVoices.getState().jobs) if (j.kind === 'failed') dismiss(j.language);
}

/** Null where the browser stores nothing. The voices work there too, but have to be downloaded every time. */
async function openCache(): Promise<Cache | null> {
  try {
    for (const name of await caches.keys())
      if (name.startsWith('from-scratch-voices-') && name !== CACHE) await caches.delete(name);
    return await caches.open(CACHE);
  } catch {
    return null;
  }
}

/** The files as local addresses, downloading what is missing. */
async function getFiles(language: Language, names: (keyof typeof sizes.english)[]): Promise<Blob[]> {
  const cache = await openCache();
  const urls = names.map((n) => new URL(`./voices/${FOLDER[language]}/${n}`, document.baseURI).href);
  const stop = new AbortController();
  let [loaded, shown] = [0, 0];

  const found = await Promise.all(urls.map(async (u) => (await cache?.match(u))?.blob()));
  if (found.every((b) => b !== undefined)) return found;
  const total = names.reduce((sum, n, i) => (found[i] ? sum : sum + sizes[FOLDER[language]][n]), 0);
  const report = (): void => show(language, { language, kind: 'download', loaded, total, cancel: () => stop.abort() });
  report();
  try {
    const answers = await Promise.all(
      urls.map(async (url, i) => {
        if (found[i]) return null;
        const res = await fetch(url, { signal: stop.signal, cache: 'no-store' });
        // The development server answers with the page when a file is missing.
        if (!res.ok || !res.body || res.headers.get('content-type')?.includes('text/html'))
          throw new Error(`${res.status} for ${url}`);
        return res.body;
      }),
    );
    return await Promise.all(
      answers.map(async (body, i) => {
        if (!body) return found[i]!;
        const parts: Uint8Array<ArrayBuffer>[] = [];
        const reader = body.getReader();
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          parts.push(r.value);
          loaded += r.value.length;
          if (performance.now() - shown < 100) continue;
          shown = performance.now();
          report();
        }
        const file = new Blob(parts);
        if (file.size !== sizes[FOLDER[language]][names[i]!]) throw new Error(`${urls[i]} is incomplete`);
        // Without room to store it, it still works until the page is closed.
        await cache?.put(urls[i]!, new Response(file)).catch(() => undefined);
        return file;
      }),
    );
  } catch (e) {
    const cancelled = stop.signal.aborted;
    stop.abort();
    throw cancelled ? new DOMException('Cancelled', 'AbortError') : e;
  }
}

const models = new Map<Language, PhononTTS>();

async function open(language: Language, gender: Gender): Promise<PhononTTS> {
  const ready = models.get(language);
  if (ready?.voices.includes(gender)) return ready;
  if (refused.has(language)) throw new Error('Not available');

  let why: 'download' | 'start' = 'download';
  try {
    const voiceFile = `${gender}.safetensors` as const;
    const files = await getFiles(
      language,
      ready ? [voiceFile] : [voiceFile, 'model.gguf', 'tokenizer.json', 'config.json'],
    );
    why = 'start';
    show(language, { language, kind: 'start' });
    const urls = files.map((f) => URL.createObjectURL(f));
    try {
      if (ready) await ready.addVoice(gender, urls[0]!);
      else {
        const { PhononTTS } = await import('phonon-tts');
        const [voice, q8, tokenizer, config] = urls as [string, string, string, string];
        const model = { weights: { q8 }, tokenizer, config, voices: { [gender]: voice } };
        models.set(language, await PhononTTS.load({ lang: CODE[language], cache: false, model }));
      }
    } finally {
      urls.forEach((u) => URL.revokeObjectURL(u));
    }
    dismiss(language);
    return models.get(language)!;
  } catch (e) {
    refused.add(language);
    const cancelled = e instanceof DOMException && e.name === 'AbortError';
    if (!cancelled) console.warn('Voice not available:', e);
    const again = () => {
      refused.delete(language);
      loadVoice(language, gender).catch(() => undefined);
    };
    show(language, cancelled ? null : { language, kind: 'failed', why, again });
    throw e;
  }
}

const last = new Map<Language, Promise<unknown>>();
/** Loads a voice, one after the other for each language. Fails when there is none or the download was cancelled. */
export function loadVoice(language: Language, gender: Gender): Promise<PhononTTS> {
  const next = (last.get(language) ?? Promise.resolve()).catch(() => undefined).then(() => open(language, gender));
  last.set(language, next);
  return next;
}
