import type { Sound } from '../model/types';
import { decodeAdpcm } from '../sound/adpcm';
import { say } from '../speech/speech';
import type { Gender, Language } from '../speech/voices';
import type { Actor } from './actor';

let shared: AudioContext | null = null;
export const audioContext = (): AudioContext => (shared ??= new AudioContext());

const decoded = new Map<string, Promise<AudioBuffer>>();
export function decodeSound(s: Pick<Sound, 'data'>): Promise<AudioBuffer> {
  let p = decoded.get(s.data);
  if (!p) {
    p = fetch(s.data)
      .then((r) => r.arrayBuffer())
      .then((b) => {
        // Scratch stores many sounds as ADPCM, which most browsers cannot decode.
        const raw = decodeAdpcm(b);
        if (!raw) return audioContext().decodeAudioData(b);
        const buffer = audioContext().createBuffer(1, Math.max(1, raw.samples.length), raw.rate);
        buffer.copyToChannel(raw.samples, 0);
        return buffer;
      });
    p.catch(() => decoded.delete(s.data));
    decoded.set(s.data, p);
    if (decoded.size > 100) decoded.delete(decoded.keys().next().value!);
  }
  return p;
}

interface Voice {
  actor: Actor;
  source: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode;
  finish: () => void;
}

export class AudioEngine {
  private voices = new Set<Voice>();
  /** Speech in the making or being spoken. */
  private speeches = new Set<{ actor: Actor; stop: () => void }>();
  private mic: { analyser: AnalyserNode; data: Float32Array<ArrayBuffer> } | 'pending' | 'denied' | null = null;

  /** Starts a sound; `done` turns true when it ends or is stopped. */
  play(actor: Actor, sound: Sound): { done: boolean } {
    const state = { done: false };
    void (async () => {
      const ctx = audioContext();
      if (ctx.state === 'suspended') await ctx.resume();
      const buffer = await decodeSound(sound);
      if (state.done) return;
      this.start(actor, buffer, () => (state.done = true));
    })().catch(() => (state.done = true));
    return state;
  }

  /** Reads a text aloud; `done` turns true when it ends, is stopped or no voice could be loaded. */
  speak(actor: Actor, text: string, gender: Gender, language: Language): { done: boolean } {
    const state = { done: false };
    const stopped = new AbortController();
    const speech = {
      actor,
      // At once, as a voice may still be downloading.
      stop: () => {
        stopped.abort();
        state.done = true;
      },
    };
    this.speeches.add(speech);
    void (async () => {
      const ctx = audioContext();
      if (ctx.state === 'suspended') await ctx.resume();
      for await (const { samples, rate } of say(text, gender, language, stopped.signal)) {
        if (stopped.signal.aborted) return;
        const buffer = ctx.createBuffer(1, Math.max(1, samples.length), rate);
        buffer.copyToChannel(samples, 0);
        await new Promise<void>((done) => this.start(actor, buffer, done));
        if (stopped.signal.aborted) return;
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        state.done = true;
        this.speeches.delete(speech);
      });
    return state;
  }

  private start(actor: Actor, buffer: AudioBuffer, ended: () => void): void {
    const ctx = audioContext();
    const source = new AudioBufferSourceNode(ctx, { buffer });
    const gain = new GainNode(ctx);
    const pan = new StereoPannerNode(ctx);
    source.connect(gain).connect(pan).connect(ctx.destination);
    const voice: Voice = {
      actor,
      source,
      gain,
      pan,
      finish: () => {
        this.voices.delete(voice);
        ended();
      },
    };
    source.onended = voice.finish;
    this.voices.add(voice);
    this.update(actor);
    source.start();
  }

  /** Applies the actor's volume, pitch and pan to everything it is playing. */
  update(actor: Actor): void {
    for (const v of this.voices) {
      if (v.actor !== actor) continue;
      v.gain.gain.value = actor.volume / 100;
      v.pan.pan.value = actor.soundEffects.pan / 100;
      v.source.playbackRate.value = 2 ** (actor.soundEffects.pitch / 120);
    }
  }

  stopAll(actor?: Actor): void {
    for (const s of this.speeches) if (!actor || s.actor === actor) s.stop();
    for (const v of [...this.voices]) {
      if (actor && v.actor !== actor) continue;
      v.source.stop();
      v.finish();
    }
  }

  /** 0..100, or -1 without a microphone. Asks for access on first use. */
  loudness(): number {
    if (this.mic === null) {
      this.mic = 'pending';
      navigator.mediaDevices
        ?.getUserMedia({ audio: true })
        .then((stream) => {
          const ctx = audioContext();
          const analyser = new AnalyserNode(ctx, { fftSize: 1024 });
          ctx.createMediaStreamSource(stream).connect(analyser);
          this.mic = { analyser, data: new Float32Array(1024) };
        })
        .catch(() => (this.mic = 'denied'));
    }
    if (this.mic === null || typeof this.mic === 'string') return -1;
    this.mic.analyser.getFloatTimeDomainData(this.mic.data);
    let sum = 0;
    for (const x of this.mic.data) sum += x * x;
    return Math.min(100, Math.round(Math.sqrt(Math.sqrt(sum / 1024)) * 100));
  }
}
