import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COLLECTIONS, type Assets, type Item } from '../assets/collections';
import { t as translate } from '../i18n';
import type { Sound } from '../model/types';
import { addCostume, addSound, addSprite, set, setTab, useTarget } from '../store/store';
import { audioContext, decodeSound } from '../vm/audio';
import { closeDialog } from './dialogs';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { uploadSprite } from './Sprites';

const ALL = 'all';
/** The group picked last, kept until the page is closed. */
let lastGroup = COLLECTIONS[0]!.id;

/** Plays one sound at a time. */
function usePreview() {
  const [playing, setPlaying] = useState<Item<Sound> | null>(null);
  const node = useRef<AudioBufferSourceNode | null>(null);
  const wanted = useRef<Item<Sound> | null>(null);
  const stop = () => {
    wanted.current = null;
    node.current?.stop();
    node.current = null;
    setPlaying(null);
  };
  useEffect(() => stop, []);
  const toggle = async (item: Item<Sound>) => {
    const again = wanted.current === item;
    stop();
    if (again) return;
    wanted.current = item;
    setPlaying(item);
    const ctx = audioContext();
    void ctx.resume();
    try {
      const buffer = await decodeSound(await item.make());
      // Another one was picked, or the window closed, while this one was loading.
      if (wanted.current !== item) return;
      const source = new AudioBufferSourceNode(ctx, { buffer });
      source.connect(ctx.destination);
      source.onended = () => node.current === source && stop();
      source.start();
      node.current = source;
    } catch {
      if (wanted.current === item) stop();
      set({ notice: translate('"{{name}}" could not be loaded.', { name: item.name }) });
    }
  };
  return { playing, toggle };
}

export function LibraryDialog({ what }: { what: 'sprites' | 'costumes' | 'sounds' }) {
  const { t } = useTranslation();
  const target = useTarget();
  const [group, setGroup] = useState(lastGroup);
  /** What has been loaded so far; null when a collection cannot be loaded. */
  const [loaded, setLoaded] = useState<Record<string, Assets | null>>({});
  const { playing, toggle } = usePreview();
  /** Sounds are heard first and added with the button. */
  const [chosen, setChosen] = useState<Item<Sound> | null>(null);
  const kind = what === 'costumes' && target.isStage ? 'backdrops' : what;
  const shown = COLLECTIONS.filter((c) => group === ALL || c.id === group);

  useEffect(() => {
    let live = true;
    for (const c of shown)
      c.load()
        .catch(() => null)
        .then((assets) => live && setLoaded((now) => ({ ...now, [c.id]: assets })));
    return () => {
      live = false;
    };
  }, [group]);

  const pick = <T,>(item: Item<T>, add: (made: T) => void) => {
    closeDialog();
    item
      .make()
      .then(add)
      .catch(() => set({ notice: translate('"{{name}}" could not be loaded.', { name: item.name }) }));
  };
  const addChosen = (s: Item<Sound>) => pick(s, (x) => addSound(target.id, x));
  const cards = (id: string, assets: Assets) => {
    if (kind === 'sounds')
      return assets.sounds.map((s, i) => (
        <button
          key={`${id}${i}`}
          type="button"
          className="card"
          aria-pressed={chosen === s}
          onClick={() => {
            setChosen(s);
            void toggle(s);
          }}
          onDoubleClick={() => addChosen(s)}
        >
          <Icon name={playing === s ? 'stop' : 'play'} />
          {s.name}
        </button>
      ));
    const card = <T,>(item: Item<T>, i: number, add: (made: T) => void) => (
      <button key={`${id}${i}`} className="card" onClick={() => pick(item, add)}>
        <img src={item.preview} alt="" loading="lazy" />
        {item.name}
      </button>
    );
    return kind === 'sprites'
      ? assets.sprites.map((s, i) => card(s, i, addSprite))
      : assets[kind].map((c, i) =>
          card(c, i, (x) => {
            addCostume(target.id, x);
            // Also when the library was opened from the stage, next to the code.
            setTab('costumes');
          }),
        );
  };
  const title = {
    sprites: t('Choose a Sprite'),
    costumes: t('Choose a Costume'),
    backdrops: t('Choose a Backdrop'),
    sounds: t('Choose a Sound'),
  }[kind];
  return (
    <Modal title={title} wide>
      <div className="library-head">
        <label className="library-group">
          {t('Collection')}
          <select
            value={group}
            onChange={(e) => {
              setChosen(null);
              setGroup((lastGroup = e.target.value));
            }}
          >
            {COLLECTIONS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id === 'default' ? t('Default') : c.name}
              </option>
            ))}
            <option value={ALL}>{t('All')}</option>
          </select>
        </label>
        {kind === 'sprites' && (
          <button
            type="button"
            className="secondary"
            onClick={() => void uploadSprite().then((ok) => ok && closeDialog())}
          >
            <Icon name="upload" />
            {t('Import from file')}
          </button>
        )}
      </div>
      {/* A new group starts at the top again. */}
      <div key={group} className="library">
        {shown.map((c) => {
          const assets = loaded[c.id];
          if (assets) return cards(c.id, assets);
          return (
            <p key={c.id} className="hint" role="status">
              {assets === null ? t('"{{name}}" could not be loaded.', { name: c.name }) : t('Loading…')}
            </p>
          );
        })}
      </div>
      {kind === 'sounds' && (
        <div className="actions">
          <button type="button" className="secondary" onClick={closeDialog}>
            {t('Cancel')}
          </button>
          <button type="button" className="primary" disabled={!chosen} onClick={() => chosen && addChosen(chosen)}>
            {t('Add sound')}
          </button>
        </div>
      )}
    </Modal>
  );
}
