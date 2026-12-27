import { englishNumbers, germanNumbers } from './numbers';
import { loadVoice, type Gender, type Language } from './voices';

export interface Spoken {
  samples: Float32Array<ArrayBuffer>;
  rate: number;
}

/** Texts are often repeated in loops. */
const recent = new Map<string, Spoken>();
const KEEP = 40;

/** Pieces of whole sentences. Very short ones stay together, they sound better that way. */
export function pieces(text: string): string[] {
  const out: string[] = [];
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    const s = segment.trim();
    if (!s) continue;
    if (out.length && out.at(-1)!.length < 60) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  // Nothing to pronounce in "..." or "🙂".
  return out.filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** Speaks a text piece by piece. The next piece is made while the one before is playing. */
export async function* say(
  text: string,
  gender: Gender,
  language: Language,
  signal: AbortSignal,
): AsyncGenerator<Spoken> {
  const todo = pieces(language === 'German' ? germanNumbers(text) : englishNumbers(text));
  if (!todo.length) return;
  const model = await loadVoice(language, gender);
  const make = async (piece: string): Promise<Spoken> => {
    const key = `${language} ${gender} ${piece}`;
    const known = recent.get(key);
    if (known) return known;
    const samples = (await model.synth(piece, { voice: gender, signal })) as Float32Array<ArrayBuffer>;
    const made = { samples, rate: model.sampleRate };
    if (!signal.aborted) {
      recent.set(key, made);
      if (recent.size > KEEP) recent.delete(recent.keys().next().value!);
    }
    return made;
  };
  let next: Promise<Spoken> | null = null;
  for (let i = 0; i < todo.length && !signal.aborted; i++) {
    const now: Spoken = await (next ?? make(todo[i]!));
    next = i + 1 < todo.length ? make(todo[i + 1]!) : null;
    next?.catch(() => undefined);
    yield now;
  }
}
