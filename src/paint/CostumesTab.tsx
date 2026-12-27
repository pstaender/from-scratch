import { useTranslation } from 'react-i18next';
import { DEFAULT_BACKDROP, spriteCostume } from '../assets/library';
import { uid, uniqueName, type Costume } from '../model/types';
import { addCostume, selectCostume, set, updateCostume, updateTarget, useTarget } from '../store/store';
import { AssetList } from '../ui/AssetList';
import { closeDialog, openDialog } from '../ui/dialogs';
import { download } from '../ui/files';
import { AddMenu, Field, emptyCostume, newPixelArt, uploadCostumes } from '../ui/Sprites';
import { costumeUrl } from '../vm/images';
import { BitmapEditor, toBitmap } from './BitmapEditor';
import type { Picture } from './shared';
import { traceBitmap } from './trace';
import { BACKDROP_SIZES, SPRITE_SIZES, findPixels, toPixelArt } from './pixel-art';
import { PixelEditor } from './PixelEditor';
import { VectorEditor } from './VectorEditor';

export function CostumesTab() {
  const { t: tr } = useTranslation();
  const t = useTarget();
  const c = t.costumes[t.costume] ?? t.costumes[0]!;
  const noun = t.isStage ? 'Backdrop' : 'Costume';
  const convertDrawings = async (drawings: Costume[], make: (c: Costume, p: Picture) => Promise<Picture>) => {
    const made = new Map<string, Picture>();
    try {
      for (const x of drawings) made.set(x.id, await make(x, await toBitmap(x, costumeUrl(x))));
    } catch {
      return set({ notice: tr('The picture could not be converted.') });
    }
    // All at once, or none.
    updateTarget(t.id, ({ costumes }) => ({ costumes: costumes.map((x) => ({ ...x, ...made.get(x.id) })) }));
  };
  const convert = async () => {
    // Read the id now: the user may have moved on by the time decoding is done.
    const { id } = c;
    if (c.format === 'svg') {
      const picture = await toBitmap(c, costumeUrl(c));
      // There is nothing to choose for an empty one.
      if (picture.width <= 1) return updateCostume(t.id, id, picture);
      const drawings = t.costumes.filter((x) => x.format === 'svg' && (x.id === id || x.width > 1));
      return openDialog({
        kind: 'bitmap',
        drawing: c,
        picture,
        more: drawings.length > 1,
        done: (make, all) => void convertDrawings(all ? drawings : [c], make),
      });
    }
    const stop = new AbortController();
    openDialog({ kind: 'busy', title: tr('Converting to vector…'), cancel: () => stop.abort() });
    try {
      const { format, data, pixel } = await traceBitmap(c, stop.signal);
      updateCostume(t.id, id, { format, data, pixel });
    } catch {
      if (stop.signal.aborted) return;
      set({ notice: tr('The picture could not be converted.') });
    }
    closeDialog();
  };
  const editPixels = async () => {
    const { id } = c;
    const found = await findPixels(c);
    if (found) return updateCostume(t.id, id, { pixel: found });
    openDialog({
      kind: 'pixels',
      title: tr('Pixel editor'),
      hint: tr('The picture is redrawn with this many pixels. Duplicate it first to keep the original.'),
      sizes: t.isStage ? BACKDROP_SIZES : SPRITE_SIZES,
      value: t.isStage ? [160, 120] : [32, 32],
      done: (size) => void toPixelArt(c, size).then((p) => updateCostume(t.id, id, p)),
    });
  };
  const save = (x: typeof c) => {
    if (x.format === 'svg') return download(`${x.name}.svg`, x.data, 'image/svg+xml');
    const bytes = Uint8Array.from(atob(x.data.slice(x.data.indexOf(',') + 1)), (ch) => ch.charCodeAt(0));
    download(`${x.name}.png`, bytes, 'image/png');
  };
  /** Without any backdrop the stage is plain white. */
  const plain = spriteCostume(DEFAULT_BACKDROP);
  const removable = t.costumes.length > 1 || (t.isStage && c.data !== plain.data);
  const remove = (i: number) => {
    const costumes = t.costumes.filter((_, j) => j !== i);
    updateTarget(t.id, { costumes: costumes.length ? costumes : [plain], costume: Math.max(0, i - 1) });
  };
  const Editor = c.format === 'svg' ? VectorEditor : c.pixel ? PixelEditor : BitmapEditor;
  return (
    <div className="asset-tab">
      <AssetList
        label={tr(`${noun}s`)}
        items={t.costumes}
        index={t.costume}
        preview={(x) => (
          <img src={costumeUrl(x)} className={x.pixel ? 'pixelated' : undefined} alt="" draggable={false} />
        )}
        detail={(x) => `${Math.round(x.width)} × ${Math.round(x.height)}`}
        onSelect={(i) => selectCostume(t.id, i)}
        onReorder={(costumes, costume) => updateTarget(t.id, { costumes, costume })}
        onCopy={(x) => addCostume(t.id, { ...x, id: uid() })}
        onSave={save}
        onDelete={removable ? remove : null}
        add={
          <AddMenu
            label={tr(noun)}
            items={[
              {
                icon: 'shapes',
                label: tr(`Choose a ${noun}`),
                run: () => openDialog({ kind: 'library', what: 'costumes' }),
              },
              {
                icon: 'brush',
                label: tr('Paint'),
                run: () => addCostume(t.id, emptyCostume(`${noun.toLowerCase()}1`)),
              },
              {
                icon: 'pixels',
                label: tr('Pixel art'),
                run: () => newPixelArt(t.isStage, (x) => addCostume(t.id, x)),
              },
              ...(t.isStage
                ? [
                    {
                      icon: 'gradient' as const,
                      label: tr('Color or gradient'),
                      run: () => openDialog({ kind: 'color' }),
                    },
                  ]
                : []),
              {
                icon: 'upload',
                label: tr(t.isStage ? 'Upload a backdrop' : 'Upload a costume'),
                run: () => void uploadCostumes(t.id),
              },
            ]}
          />
        }
      />
      <div className="paint">
        <div className="paint-head">
          <Field
            label={tr(noun)}
            value={c.name}
            onCommit={(v) =>
              v.trim() &&
              updateCostume(t.id, c.id, {
                name: uniqueName(
                  v.trim(),
                  t.costumes.filter((x) => x.id !== c.id).map((x) => x.name),
                ),
              })
            }
          />
          <button className="secondary" onClick={() => void convert()}>
            {tr(c.format === 'svg' ? 'Convert to Bitmap' : 'Convert to Vector')}
          </button>
          {c.format === 'png' && (
            <button
              className="secondary"
              onClick={() => (c.pixel ? updateCostume(t.id, c.id, { pixel: undefined }) : void editPixels())}
            >
              {tr(c.pixel ? 'Bitmap editor' : 'Pixel editor')}
            </button>
          )}
          {t.isStage && c.width > 1 && (
            <button className="secondary" onClick={() => openDialog({ kind: 'adjust', id: c.id })}>
              {tr('Size and position')}
            </button>
          )}
        </div>
        <Editor key={`${c.id}:${c.format}:${!!c.pixel}`} costume={c} onChange={(p) => updateCostume(t.id, c.id, p)} />
      </div>
    </div>
  );
}
