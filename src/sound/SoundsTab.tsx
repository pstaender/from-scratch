import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { t as translate } from '../i18n';
import { useSettings } from '../store/settings';
import { uid, uniqueName, type Sound } from '../model/types';
import { addSound, selectTarget, set, updateSound, updateTarget, useApp, useTarget } from '../store/store';
import { AssetList } from '../ui/AssetList';
import { openDialog } from '../ui/dialogs';
import { download, makeSound, mono, pickFiles, readSound } from '../ui/files';
import { Icon, IconButton } from '../ui/Icon';
import { usePinchZoom } from '../ui/pinch';
import { Zoom } from '../paint/VectorEditor';
import { AddMenu, Field } from '../ui/Sprites';
import { audioContext, decodeSound } from '../vm/audio';
import { EFFECTS, slice, splice, type EffectName, type Samples } from './effects';

let clipboard: { samples: Samples; rate: number } | null = null;

export function SoundsTab() {
  const { t: tr } = useTranslation();
  const t = useTarget();
  const [index, setIndex] = useState(0);
  const [recording, setRecording] = useState<MediaRecorder | null>(null);
  const at = Math.min(index, t.sounds.length - 1);
  const sound = t.sounds[at];
  const last = useRef(t.sounds.length);
  // Show a sound as soon as it is added.
  useEffect(() => {
    if (t.sounds.length > last.current) setIndex(t.sounds.length - 1);
    last.current = t.sounds.length;
  }, [t.sounds.length]);
  useEffect(() => () => recording?.stream.getTracks().forEach((x) => x.stop()), [recording]);

  const upload = async () => {
    for (const f of await pickFiles('audio/*', true))
      try {
        addSound(t.id, await readSound(f));
      } catch {
        set({ notice: translate('"{{name}}" is not a sound this browser can read.', { name: f.name }) });
      }
  };
  const record = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((x) => x.stop());
        setRecording(null);
        void readSound(new File(chunks, 'recording1'))
          .then((s) => addSound(t.id, s))
          .catch(() => set({ notice: translate('Nothing was recorded.') }));
      };
      rec.start();
      setRecording(rec);
    } catch {
      set({ notice: translate('The microphone is not available. Check the browser permission.') });
    }
  };
  return (
    <div className="asset-tab">
      <AssetList
        label={tr('Sounds')}
        items={t.sounds}
        index={at}
        preview={() => <Icon name="sound" size={34} />}
        detail={(x) => tr('{{n}} s', { n: x.duration.toFixed(2) })}
        onSelect={setIndex}
        onReorder={(sounds, i) => {
          updateTarget(t.id, { sounds });
          setIndex(i);
        }}
        onCopy={(x) => addSound(t.id, { ...x, id: uid() })}
        onSave={(x) =>
          void fetch(x.data)
            .then((r) => r.blob())
            .then((b) => download(`${x.name}.wav`, b, b.type))
        }
        onDelete={(i) => {
          updateTarget(t.id, { sounds: t.sounds.filter((_, j) => j !== i) });
          setIndex(Math.max(0, i - 1));
        }}
        add={
          <AddMenu
            label={tr('Sound')}
            items={[
              {
                icon: 'shapes',
                label: tr('Choose a Sound'),
                run: () => openDialog({ kind: 'library', what: 'sounds' }),
              },
              { icon: 'mic', label: tr('Record'), run: () => void record() },
              { icon: 'upload', label: tr('Upload a sound'), run: () => void upload() },
            ]}
          />
        }
      />
      {sound ? (
        <SoundEditor
          key={sound.id}
          targetId={t.id}
          sound={sound}
          names={t.sounds.filter((s) => s.id !== sound.id).map((s) => s.name)}
        />
      ) : (
        <div className="empty">
          <p>
            {tr('{{name}} has no sounds. Choose, record or upload one.', {
              name: t.isStage ? tr('Stage') : t.name.trim() || tr('Unnamed sprite'),
            })}
          </p>
          <OtherSounds id={t.id} />
        </div>
      )}
      {recording && (
        <div className="notice recording" role="alert">
          <Icon name="mic" />
          {tr('Recording…')}
          <button onClick={() => recording.stop()}>{tr('Stop and keep')}</button>
        </div>
      )}
    </div>
  );
}

/** Sounds belong to one sprite, so point to the others that have some. */
function OtherSounds({ id }: { id: string }) {
  const { t: tr } = useTranslation();
  const targets = useApp((s) => s.project.targets);
  const others = targets.filter((t) => t.id !== id && t.sounds.length);
  if (!others.length) return null;
  return (
    <section className="other-sounds">
      <h3>{tr('Sounds in this project')}</h3>
      <ul>
        {others.map((t) => (
          <li key={t.id}>
            <button onClick={() => selectTarget(t.id)}>
              <strong>{t.isStage ? tr('Stage') : t.name.trim() || tr('Unnamed sprite')}</strong>
              <span>{t.sounds.map((s) => s.name).join(', ')}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ZOOM = [1, 20] as const;

function SoundEditor({ targetId, sound, names }: { targetId: string; sound: Sound; names: string[] }) {
  const { t } = useTranslation();
  const dark = useSettings((s) => s.dark);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  usePinchZoom(box, zoom, setZoom, ZOOM);
  const [audio, setAudio] = useState<{ samples: Samples; rate: number } | null>(null);
  /** Selection as fractions of the length. */
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [playing, setPlaying] = useState<AudioBufferSourceNode | null>(null);
  const undo = useRef<Samples[]>([]);
  const redo = useRef<Samples[]>([]);
  const known = useRef('');

  useEffect(() => {
    if (known.current === sound.data) return;
    known.current = sound.data;
    let live = true;
    decodeSound(sound)
      .then((b) => live && setAudio({ samples: mono(b), rate: b.sampleRate }))
      .catch(() => set({ notice: translate('"{{name}}" cannot be played in this browser.', { name: sound.name }) }));
    return () => {
      live = false;
    };
  }, [sound.data]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !audio) return;
    const draw = () => {
      const { clientWidth: w, clientHeight: h } = c;
      // Browsers cannot draw on wider ones.
      const dpr = Math.min(devicePixelRatio, 16000 / w);
      c.width = w * dpr;
      c.height = h * dpr;
      const ctx = c.getContext('2d')!;
      ctx.scale(dpr, dpr);
      ctx.fillStyle = dark ? '#b4b8bd' : '#5f6368';
      const step = audio.samples.length / w;
      for (let x = 0; x < w; x += 3) {
        let peak = 0;
        for (let i = Math.floor(x * step); i < (x + 3) * step && i < audio.samples.length; i++)
          peak = Math.max(peak, Math.abs(audio.samples[i]!));
        const bar = Math.max(2, peak * h * 0.92);
        ctx.fillRect(x, (h - bar) / 2, 2, bar);
      }
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(c);
    return () => watch.disconnect();
  }, [audio, dark]);
  useEffect(() => () => playing?.stop(), [playing]);

  const range = (): [number, number] =>
    audio
      ? sel
        ? [Math.round(sel[0] * audio.samples.length), Math.round(sel[1] * audio.samples.length)]
        : [0, audio.samples.length]
      : [0, 0];

  const store = (samples: Samples, rate: number) => {
    playing?.stop();
    setAudio({ samples, rate });
    void makeSound(sound.name, samples, rate).then((s) => {
      known.current = s.data;
      updateSound(targetId, sound.id, { data: s.data, duration: s.duration });
    });
  };
  const change = (next: Samples, keep: [number, number] | null = null) => {
    if (!audio || !next.length) return;
    undo.current.push(audio.samples);
    redo.current = [];
    setSel(keep);
    store(next, audio.rate);
  };
  const travel = (from: { current: Samples[] }, to: { current: Samples[] }) => {
    const s = from.current.pop();
    if (!s || !audio) return;
    to.current.push(audio.samples);
    setSel(null);
    store(s, audio.rate);
  };
  const effect = (name: EffectName) => {
    if (!audio) return;
    const [a, b] = range();
    const middle = EFFECTS[name](slice(audio.samples, a, b), audio.rate);
    const next = splice(audio.samples, a, b, middle);
    change(next, sel && [a / next.length, (a + middle.length) / next.length]);
  };

  const play = () => {
    if (playing) return playing.stop();
    if (!audio) return;
    const ctx = audioContext();
    void ctx.resume();
    const [a, b] = range();
    const buffer = ctx.createBuffer(1, Math.max(1, b - a), audio.rate);
    buffer.getChannelData(0).set(audio.samples.subarray(a, b));
    const node = new AudioBufferSourceNode(ctx, { buffer });
    node.connect(ctx.destination);
    const start = ctx.currentTime;
    let live = true;
    const tick = () => {
      if (!live || !head.current) return;
      const f = Math.min(1, (ctx.currentTime - start) / buffer.duration);
      head.current.style.left = `${((a + (b - a) * f) / audio.samples.length) * 100}%`;
      requestAnimationFrame(tick);
    };
    node.onended = () => {
      live = false;
      setPlaying(null);
    };
    node.start();
    setPlaying(node);
    requestAnimationFrame(tick);
  };

  const mark = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const f = (x: number) => Math.max(0, Math.min(1, (x - r.left) / r.width));
    const from = f(e.clientX);
    el.setPointerCapture(e.pointerId);
    setSel(null);
    const move = (ev: PointerEvent) => {
      const to = f(ev.clientX);
      setSel(Math.abs(to - from) < 0.005 ? null : [Math.min(from, to), Math.max(from, to)]);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const [a, b] = range();
  return (
    <div className="sound-editor">
      <div className="paint-head">
        <Field
          label={t('Sound')}
          value={sound.name}
          onCommit={(v) => v.trim() && updateSound(targetId, sound.id, { name: uniqueName(v.trim(), names) })}
        />
        <IconButton icon="undo" label={t('Undo')} disabled={!undo.current.length} onClick={() => travel(undo, redo)} />
        <IconButton icon="redo" label={t('Redo')} disabled={!redo.current.length} onClick={() => travel(redo, undo)} />
        <span className="divider" />
        <IconButton
          icon="copy"
          text
          label={t('Copy')}
          disabled={!audio}
          onClick={() => {
            if (audio) clipboard = { samples: slice(audio.samples, a, b), rate: audio.rate };
          }}
        />
        <IconButton
          icon="paste"
          text
          label={t('Paste')}
          disabled={!audio}
          onClick={() => audio && clipboard && change(splice(audio.samples, sel ? a : b, b, clipboard.samples))}
        />
        <IconButton
          icon="crop"
          text
          label={t('Keep selection')}
          disabled={!sel}
          onClick={() => audio && change(slice(audio.samples, a, b))}
        />
        <IconButton
          icon="trash"
          text
          label={t('Delete')}
          disabled={!sel}
          onClick={() => audio && change(splice(audio.samples, a, b))}
        />
      </div>
      <div className="wave-box">
        <div className="wave" dir="ltr" ref={box}>
          <div style={{ width: `${zoom * 100}%` }} onPointerDown={mark}>
            <canvas ref={canvas} role="img" aria-label={t('Waveform. Drag to select a part.')} />
            {sel && (
              <div className="selection" style={{ left: `${sel[0] * 100}%`, width: `${(sel[1] - sel[0]) * 100}%` }} />
            )}
            {playing && <div className="playhead" ref={head} />}
          </div>
        </div>
        <Zoom zoom={zoom} onChange={setZoom} range={ZOOM} />
      </div>
      <div className="effects">
        <button className="play" aria-label={playing ? t('Stop') : t('Play')} onClick={play}>
          <Icon name={playing ? 'stop' : 'play'} size={28} />
        </button>
        {(Object.keys(EFFECTS) as EffectName[]).map((name) => (
          <button key={name} className="secondary" disabled={!audio} onClick={() => effect(name)}>
            {t(name)}
          </button>
        ))}
      </div>
      <p className="hint">
        {sel ? t('Changes apply to the selected part.') : t('Drag across the wave to change just a part of it.')}
      </p>
      <OtherSounds id={targetId} />
    </div>
  );
}
