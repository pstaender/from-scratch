import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { t as translate, targetName } from '../i18n';
import { newTarget } from '../model/factory';
import { STAGE_H, STAGE_W, uid, type Costume, type RotationStyle, type Target } from '../model/types';
import {
  addCostume,
  addCostumes,
  addSprite,
  deleteSprite,
  duplicateSprite,
  renameSprite,
  setLayer,
  reorderSprites,
  selectCostume,
  selectTarget,
  set,
  setTab,
  updateTarget,
  useApp,
  useTarget,
} from '../store/store';
import { costumeUrl } from '../vm/images';
import { BACKDROP_SIZES, SPRITE_SIZES, emptyPixelArt } from '../paint/pixel-art';
import { openDialog } from './dialogs';
import { readCostumes } from '../paint/import-frames';
import { pickFiles, stem } from './files';
import { decimalPoint } from '../vm/values';
import { Icon, IconButton } from './Icon';
import { isScrubbing } from './scrub';

export const emptyCostume = (name: string): Costume => ({
  id: uid(),
  name,
  format: 'svg',
  data: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"/>',
  width: 1,
  height: 1,
  cx: 0,
  cy: 0,
});

/** Text box that commits on Enter or when left. */
export function Field({
  label,
  value,
  onCommit,
  number,
  disabled,
  hint,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  number?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const next = number && draft ? decimalPoint(draft) : draft;
    if (next !== null && next !== value && (!number || (next.trim() && Number.isFinite(Number(next))))) onCommit(next);
    setDraft(null);
  };
  return (
    <label className={number ? 'field number' : 'field'} title={hint}>
      <span>{label}</span>
      <input
        value={draft ?? value}
        disabled={disabled}
        inputMode={number ? 'decimal' : undefined}
        onChange={(e) => (number && isScrubbing() ? onCommit(e.target.value) : setDraft(e.target.value))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
    </label>
  );
}

function SpriteInfo({ t }: { t: Target }) {
  const { t: tr } = useTranslation();
  // One field changed in quick succession is one step to undo.
  const change = (patch: Partial<Target>) => updateTarget(t.id, patch, { key: `info ${t.id} ${Object.keys(patch)}` });
  const layer = useApp((s) => s.project.targets.indexOf(t));
  const styles: [RotationStyle, string][] = [
    ['all around', tr('All around')],
    ['left-right', tr('Left / right')],
    ["don't rotate", tr("Don't rotate")],
  ];
  return (
    <div className="sprite-info">
      <Field label={tr('Sprite')} value={t.name} onCommit={(v) => renameSprite(t.id, v)} />
      <Field label="x" number value={String(Math.round(t.x))} onCommit={(v) => change({ x: Number(v) })} />
      <Field label="y" number value={String(Math.round(t.y))} onCommit={(v) => change({ y: Number(v) })} />
      <div className="show" role="group" aria-label={tr('Show')}>
        <IconButton icon="eye" label={tr('Show sprite')} active={t.visible} onClick={() => change({ visible: true })} />
        <IconButton
          icon="hide"
          label={tr('Hide sprite')}
          active={!t.visible}
          onClick={() => change({ visible: false })}
        />
      </div>
      <Field
        label={tr('Size')}
        number
        value={String(Math.round(t.size))}
        onCommit={(v) => change({ size: Math.max(1, Number(v)) })}
      />
      <Field
        label={tr('Direction')}
        number
        value={String(Math.round(t.direction))}
        onCommit={(v) => change({ direction: ((((Number(v) + 179) % 360) + 360) % 360) - 179 })}
      />
      <Field
        label={tr('Layer')}
        hint={tr(
          '1 is at the back. Sprites further along in the overview cover the others; drag them there to change it.',
        )}
        number
        value={String(layer)}
        onCommit={(v) => setLayer(t.id, Number(v))}
      />
      <label className="field">
        <span>{tr('Turning')}</span>
        <select value={t.rotationStyle} onChange={(e) => change({ rotationStyle: e.target.value as RotationStyle })}>
          {styles.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function AddMenu({
  label,
  items,
}: {
  label: string;
  items: { icon: Parameters<typeof Icon>[0]['name']; label: string; run: () => void }[];
}) {
  return (
    <div className="add-menu">
      <div className="more">
        {items.slice(1).map((i) => (
          <IconButton key={i.label} icon={i.icon} label={i.label} onClick={i.run} />
        ))}
      </div>
      <button className="add" title={items[0]!.label} aria-label={items[0]!.label} onClick={items[0]!.run}>
        <Icon name="plus" size={22} />
        <span>{label}</span>
      </button>
    </div>
  );
}

/** Asks for the size, then makes an empty costume or backdrop for the pixel editor. */
export const newPixelArt = (isStage: boolean, add: (c: Costume) => void): void =>
  openDialog({
    kind: 'pixels',
    title: translate('Pixel art'),
    sizes: isStage ? BACKDROP_SIZES : SPRITE_SIZES,
    value: isStage ? [96, 72] : [16, 16],
    done: (size) => add(emptyPixelArt(isStage ? 'backdrop1' : 'costume1', size, isStage)),
  });

const report = (e: unknown) => set({ notice: e instanceof Error ? e.message : translate('This file cannot be read.') });

const PICTURES = 'image/*,.svg,.gif,.apng,.piskel';

/** A new sprite from a picture or animation. False if there is none. */
export async function uploadSprite(): Promise<boolean> {
  const [f] = await pickFiles(PICTURES);
  if (!f) return false;
  try {
    addSprite(newTarget(stem(f.name), await readCostumes(f)));
    return true;
  } catch (e) {
    report(e);
    return false;
  }
}

/** Returns how many were added. */
export async function uploadCostumes(id: string): Promise<number> {
  let added = 0;
  for (const f of await pickFiles(PICTURES, true))
    try {
      const costumes = await readCostumes(f, id === useApp.getState().project.targets[0]!.id);
      addCostumes(id, costumes);
      added += costumes.length;
    } catch (e) {
      report(e);
    }
  return added;
}

/** A backdrop as the stage shows it: cut off at the edges. */
const Backdrop = ({ c }: { c: Costume }) => (
  <span className="backdrop-thumb">
    <img
      src={costumeUrl(c)}
      alt=""
      draggable={false}
      style={{
        left: `${50 - (c.cx / STAGE_W) * 100}%`,
        top: `${50 - (c.cy / STAGE_H) * 100}%`,
        width: `${(c.width / STAGE_W) * 100}%`,
        height: `${(c.height / STAGE_H) * 100}%`,
      }}
    />
  </span>
);

export function SpritesPane() {
  const { t: tr } = useTranslation();
  const target = useTarget();
  const targets = useApp((s) => s.project.targets);
  const [dragging, setDragging] = useState<string | null>(null);
  const stage = targets[0]!;
  useEffect(() => {
    const end = () => setDragging(null);
    addEventListener('dragend', end);
    return () => removeEventListener('dragend', end);
  }, []);
  const paintSprite = () => {
    addSprite(newTarget('Sprite1', [emptyCostume('costume1')]));
    setTab('costumes');
  };
  return (
    <section className="sprites-pane" aria-label={tr('Sprites')}>
      <div className="sprites">
        {target.isStage ? (
          <div className="stage-info">
            <p className="hint">
              {tr('The stage is selected. It has backdrops instead of costumes, and no motion blocks.')}
            </p>
            {/* Keeps the height, or the sprites would move away between the two clicks of a double click. */}
            {targets[1] && (
              <div inert aria-hidden="true">
                <SpriteInfo t={targets[1]} />
              </div>
            )}
          </div>
        ) : (
          <SpriteInfo t={target} />
        )}
        <ul className="sprite-list">
          {targets.slice(1).map((t) => (
            <li
              key={t.id}
              draggable
              className={t.id === target.id ? 'selected' : ''}
              onDragStart={() => setDragging(t.id)}
              onDragOver={(e) => dragging && e.preventDefault()}
              onDrop={() => dragging && reorderSprites(dragging, t.id)}
            >
              <button
                className="tile"
                aria-pressed={t.id === target.id}
                onClick={() => selectTarget(t.id)}
                onDoubleClick={() => setTab('costumes')}
              >
                <img src={costumeUrl(t.costumes[t.costume] ?? t.costumes[0]!)} alt="" draggable={false} />
                <span>{t.name}</span>
              </button>
              {t.id === target.id && (
                <span className="tile-actions">
                  <IconButton
                    icon="copy"
                    label={tr('Duplicate {{name}}', { name: t.name })}
                    onClick={() => duplicateSprite(t.id)}
                  />
                  <IconButton
                    icon="trash"
                    label={tr('Delete {{name}}', { name: t.name })}
                    onClick={() => deleteSprite(t.id)}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
        <AddMenu
          label={tr('Sprite')}
          items={[
            {
              icon: 'shapes',
              label: tr('Choose a Sprite'),
              run: () => openDialog({ kind: 'library', what: 'sprites' }),
            },
            { icon: 'brush', label: tr('Paint a sprite'), run: paintSprite },
            {
              icon: 'pixels',
              label: tr('Pixel art'),
              run: () =>
                newPixelArt(false, (c) => {
                  addSprite(newTarget('Sprite1', [c]));
                  setTab('costumes');
                }),
            },
            { icon: 'upload', label: tr('Upload a sprite picture'), run: () => void uploadSprite() },
          ]}
        />
      </div>
      <div className={target.isStage ? 'stage-tile selected' : 'stage-tile'}>
        <button
          aria-pressed={target.isStage}
          onClick={() => selectTarget(stage.id)}
          onDoubleClick={() => setTab('costumes')}
        >
          <strong>{targetName(stage)}</strong>
          <span>{tr('Backdrops')}</span>
        </button>
        <ol className="stage-backdrops" aria-label={tr('Backdrops')}>
          {stage.costumes.map((c, i) => (
            <li key={c.id}>
              <button
                aria-pressed={i === stage.costume}
                aria-label={c.name}
                title={c.name}
                onClick={() => {
                  selectTarget(stage.id);
                  // Code with errors may keep the other sprite open.
                  if (useApp.getState().targetId !== stage.id) return;
                  selectCostume(stage.id, i);
                  setTab('costumes');
                }}
              >
                <Backdrop c={c} />
              </button>
            </li>
          ))}
        </ol>
        <AddMenu
          label={tr('Backdrop')}
          items={[
            {
              icon: 'shapes',
              label: tr('Choose a Backdrop'),
              run: () => {
                selectTarget(stage.id);
                openDialog({ kind: 'library', what: 'costumes' });
              },
            },
            {
              icon: 'brush',
              label: tr('Paint a backdrop'),
              run: () => {
                selectTarget(stage.id);
                addCostume(stage.id, emptyCostume('backdrop1'));
                setTab('costumes');
              },
            },
            {
              icon: 'pixels',
              label: tr('Pixel art'),
              run: () => {
                selectTarget(stage.id);
                newPixelArt(true, (c) => {
                  addCostume(stage.id, c);
                  setTab('costumes');
                });
              },
            },
            {
              icon: 'gradient',
              label: tr('Color or gradient'),
              run: () => {
                selectTarget(stage.id);
                openDialog({ kind: 'color' });
              },
            },
            {
              icon: 'upload',
              label: tr('Upload a backdrop'),
              run: () =>
                void uploadCostumes(stage.id).then((added) => {
                  if (!added) return;
                  selectTarget(stage.id);
                  setTab('costumes');
                }),
            },
          ]}
        />
      </div>
    </section>
  );
}
