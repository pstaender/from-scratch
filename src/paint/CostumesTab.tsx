import { useTranslation } from 'react-i18next';
import { DEFAULT_BACKDROP, spriteCostume } from '../assets/library';
import { uid, uniqueName } from '../model/types';
import { addCostume, set, updateCostume, updateTarget, useTarget } from '../store/store';
import { AssetList } from '../ui/AssetList';
import { closeDialog, openDialog } from '../ui/dialogs';
import { download } from '../ui/files';
import { AddMenu, Field, emptyCostume, uploadCostumes } from '../ui/Sprites';
import { costumeUrl } from '../vm/images';
import { BitmapEditor, toBitmap } from './BitmapEditor';
import { traceBitmap } from './trace';
import { VectorEditor } from './VectorEditor';

export function CostumesTab() {
  const { t: tr } = useTranslation();
  const t = useTarget();
  const c = t.costumes[t.costume] ?? t.costumes[0]!;
  const noun = t.isStage ? 'Backdrop' : 'Costume';
  const convert = async () => {
    // Read the id now: the user may have moved on by the time decoding is done.
    const { id } = c;
    if (c.format === 'svg') return updateCostume(t.id, id, await toBitmap(c, costumeUrl(c)));
    const stop = new AbortController();
    openDialog({ kind: 'busy', title: tr('Converting to vector…'), cancel: () => stop.abort() });
    try {
      const { format, data } = await traceBitmap(c, stop.signal);
      updateCostume(t.id, id, { format, data });
    } catch {
      if (stop.signal.aborted) return;
      set({ notice: tr('The picture could not be converted.') });
    }
    closeDialog();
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
  const Editor = c.format === 'svg' ? VectorEditor : BitmapEditor;
  return (
    <div className="asset-tab">
      <AssetList
        label={tr(`${noun}s`)}
        items={t.costumes}
        index={t.costume}
        preview={(x) => <img src={costumeUrl(x)} alt="" draggable={false} />}
        detail={(x) => `${Math.round(x.width)} × ${Math.round(x.height)}`}
        onSelect={(i) => updateTarget(t.id, { costume: i })}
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
          {t.isStage && c.width > 1 && (
            <button className="secondary" onClick={() => openDialog({ kind: 'adjust', id: c.id })}>
              {tr('Size and position')}
            </button>
          )}
        </div>
        <Editor key={`${c.id}:${c.format}`} costume={c} onChange={(p) => updateCostume(t.id, c.id, p)} />
      </div>
    </div>
  );
}
