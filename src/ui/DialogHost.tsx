import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { CATEGORIES } from '../blocks/palette';
import { AdjustDialog, ColorBackdropDialog } from '../paint/BackdropDialogs';
import { BitmapDialog } from '../paint/BitmapDialog';
import { PixelDialog } from '../paint/PixelDialog';
import { applyProc } from '../model/procs';
import { uid, uniqueName, type ProcDef, type ProcPart, type Project } from '../model/types';
import { deleteProject, listProjects } from '../store/db';
import {
  createData,
  currentTarget,
  openProject,
  stores,
  unsaved,
  updateTarget,
  useApp,
  useTarget,
} from '../store/store';
import { closeDialog, openDialog, useDialog, type Dialog } from './dialogs';
import { IconButton } from './Icon';
import { exportSb3, exportSvg, startProject } from './actions';
import { LibraryDialog } from './Library';
import { Actions, Modal } from './Modal';
import { SettingsDialog } from './Settings';

function TextDialog({ d }: { d: Dialog & { kind: 'text' } }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(d.value);
  const finish = (v: string | null) => {
    closeDialog();
    d.done(v);
  };
  return (
    <Modal title={d.title} onClose={() => finish(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          finish(value.trim() || null);
        }}
      >
        <label className="stacked">
          {d.label}
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <Actions ok={t('OK')} onCancel={() => finish(null)} />
      </form>
    </Modal>
  );
}

function ExportDialog() {
  const { t } = useTranslation();
  return (
    <Modal title={t('Export')}>
      <div className="export">
        <button
          className="format"
          onClick={() => {
            closeDialog();
            void exportSb3();
          }}
        >
          <strong>Scratch 3 (.sb3)</strong>
          <span>{t('Opens in Scratch.')}</span>
        </button>
        <button
          className="format"
          onClick={() => {
            closeDialog();
            void exportSvg();
          }}
        >
          <strong>{t('Blocks as pictures (.svg)')}</strong>
          <span>{t('One file for the stage and for each sprite that has blocks. Several come in one .zip file.')}</span>
        </button>
        <p className="hint">
          {t(
            'Scratch does not know everything this editor can do: pixel art, for example, becomes an ordinary picture. "Download project" keeps the project exactly as it is.',
          )}
        </p>
      </div>
    </Modal>
  );
}

function DataDialog({ what }: { what: 'variables' | 'lists' }) {
  const { t } = useTranslation();
  const target = useTarget();
  const [name, setName] = useState('');
  const [forAll, setForAll] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const isList = what === 'lists';
  return (
    <Modal title={t(isList ? 'New List' : 'New Variable')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const problem = createData(what, name, forAll);
          if (problem) setError(problem);
          else closeDialog();
        }}
      >
        <label className="stacked">
          {t(isList ? 'List name' : 'Variable name')}
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!target.isStage && (
          <fieldset className="choice">
            <label>
              <input type="radio" checked={forAll} onChange={() => setForAll(true)} />
              {t('For all sprites')}
            </label>
            <label>
              <input type="radio" checked={!forAll} onChange={() => setForAll(false)} />
              {t('For this sprite only')}
            </label>
          </fieldset>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <Actions ok={t('Create')} />
      </form>
    </Modal>
  );
}

function ProcDialog({ proc }: { proc: ProcDef | null }) {
  const { t } = useTranslation();
  const [parts, setParts] = useState<ProcPart[]>(proc?.parts ?? [{ kind: 'label', text: t('block name') }]);
  const [warp, setWarp] = useState(proc?.warp ?? false);
  const args = parts.filter((p) => p.kind === 'arg');
  const add = (type: 'string' | 'boolean') =>
    setParts([
      ...parts,
      {
        kind: 'arg',
        id: uid(),
        type,
        name: uniqueName(
          type === 'boolean' ? t('yes or no') : t('input'),
          args.map((a) => a.name),
        ),
      },
    ]);
  const edit = (i: number, text: string) =>
    setParts(parts.map((p, j) => (j !== i ? p : p.kind === 'label' ? { ...p, text } : { ...p, name: text })));
  const save = () => {
    const taken: string[] = [];
    const clean = parts.flatMap((p): ProcPart[] => {
      if (p.kind === 'label') return p.text.trim() ? [{ ...p, text: p.text.trim() }] : [];
      const name = uniqueName(p.name.trim() || t('input'), taken);
      taken.push(name);
      return [{ ...p, name }];
    });
    if (!clean.some((p) => p.kind === 'label')) clean.unshift({ kind: 'label', text: t('block') });
    const target = currentTarget(useApp.getState());
    const y = 40 + Math.max(0, ...target.scripts.map((s) => s.y + 160));
    updateTarget(target.id, (now) =>
      applyProc(now, { id: proc?.id ?? uid(), parts: clean, warp }, { id: uid(), x: 60, y }),
    );
    closeDialog();
  };
  return (
    <Modal title={t(proc ? 'Edit Block' : 'Make a Block')} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="proc-preview" style={{ background: CATEGORIES.myblocks.primary }}>
          {parts.map((p, i) => (
            <span key={p.kind === 'arg' ? p.id : i} className={p.kind === 'label' ? 'part label' : `part ${p.type}`}>
              <input
                aria-label={p.kind === 'label' ? t('Label') : t('Input name')}
                autoFocus={i === 0}
                value={p.kind === 'label' ? p.text : p.name}
                size={Math.max(4, (p.kind === 'label' ? p.text : p.name).length)}
                onChange={(e) => edit(i, e.target.value)}
              />
              {parts.length > 1 && (
                <button
                  type="button"
                  aria-label={t('Remove')}
                  onClick={() => setParts(parts.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
        <div className="row">
          <button type="button" className="secondary" onClick={() => add('string')}>
            {t('Add input (number or text)')}
          </button>
          <button type="button" className="secondary" onClick={() => add('boolean')}>
            {t('Add input (yes / no)')}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setParts([...parts, { kind: 'label', text: t('label') }])}
          >
            {t('Add label')}
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={warp} onChange={(e) => setWarp(e.target.checked)} />
          {t('Run without screen refresh')}
        </label>
        <Actions ok={t(proc ? 'Save' : 'Create')} />
      </form>
    </Modal>
  );
}

function NewDialog() {
  const { t } = useTranslation();
  const old = useApp((s) => s.project.name);
  // Decided when the dialog opens; a running program would keep changing it.
  const [risky] = useState(unsaved);
  const [name, setName] = useState(() => t('Untitled'));
  const [saveFirst, setSaveFirst] = useState(true);
  return (
    <Modal title={t('New project')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          closeDialog();
          void startProject(name.trim() || t('Untitled'), !risky || (saveFirst && stores()));
        }}
      >
        <label className="stacked">
          {t('Project name')}
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
        </label>
        <p className="warning">
          {risky
            ? t('The new project replaces "{{name}}", which has changes that are not saved.', { name: old })
            : stores()
              ? t(
                  'The new project replaces "{{name}}" in the editor. "{{name}}" stays available under File → My projects.',
                  { name: old },
                )
              : t('The new project replaces "{{name}}" in the editor.', { name: old })}
        </p>
        {risky && stores() && (
          <label className="check">
            <input type="checkbox" checked={saveFirst} onChange={(e) => setSaveFirst(e.target.checked)} />
            {t('Save "{{name}}" first', { name: old })}
          </label>
        )}
        <Actions ok={t('Create')} />
      </form>
    </Modal>
  );
}

function ProjectsDialog() {
  const { t, i18n } = useTranslation();
  const [list, setList] = useState<Project[] | null>(null);
  const current = useApp((s) => s.project.id);
  useEffect(() => void listProjects().then(setList), []);
  return (
    <Modal title={t('My projects')} wide>
      {list?.length === 0 && (
        <p>
          {stores()
            ? t('Nothing saved yet. Projects are saved in this browser as you work.')
            : t('Storing projects is turned off in the settings. Download the project to keep it.')}
        </p>
      )}
      <ul className="projects">
        {list?.map((p) => (
          <li key={p.id}>
            <button
              className="open"
              onClick={() => {
                closeDialog();
                if (p.id !== current) void openProject(p, 'stored');
              }}
            >
              <strong>{p.name}</strong>
              <small>{p.id === current ? t('Open now') : new Date(p.updatedAt).toLocaleString(i18n.language)}</small>
            </button>
            {p.id !== current && (
              <IconButton
                icon="trash"
                label={t('Delete {{name}}', { name: p.name })}
                onClick={() => {
                  if (confirm(t('Delete "{{name}}"? This cannot be undone.', { name: p.name })))
                    void deleteProject(p.id).then(() => setList(list.filter((x) => x.id !== p.id)));
                }}
              />
            )}
          </li>
        ))}
      </ul>
      <div className="actions">
        <button className="primary" onClick={() => openDialog({ kind: 'new' })}>
          {t('New project')}
        </button>
      </div>
    </Modal>
  );
}

export function Dialogs() {
  const { t } = useTranslation();
  const { dialog: d } = useDialog();
  switch (d?.kind) {
    case 'text':
      return <TextDialog key={d.title} d={d} />;
    case 'data':
      return <DataDialog what={d.what} />;
    case 'proc':
      return <ProcDialog proc={d.proc} />;
    case 'new':
      return <NewDialog />;
    case 'settings':
      return <SettingsDialog />;
    case 'color':
      return <ColorBackdropDialog />;
    case 'bitmap':
      return <BitmapDialog d={d} />;
    case 'pixels':
      return <PixelDialog key={d.title} d={d} />;
    case 'busy': {
      const cancel = () => {
        closeDialog();
        d.cancel();
      };
      return (
        <Modal title={d.title} onClose={cancel}>
          <progress className="busy" aria-label={d.title} />
          <p className="hint">{t('Large pictures can take half a minute.')}</p>
          <div className="actions">
            <button className="secondary" onClick={cancel}>
              {t('Cancel')}
            </button>
          </div>
        </Modal>
      );
    }
    case 'adjust':
      return <AdjustDialog key={d.id} id={d.id} />;
    case 'export':
      return <ExportDialog />;
    case 'projects':
      return <ProjectsDialog />;
    case 'library':
      return <LibraryDialog what={d.what} />;
    case 'warnings':
      return (
        <Modal title={d.title}>
          <ul className="warnings">
            {d.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
          <div className="actions">
            <button className="primary" onClick={closeDialog}>
              {t('OK')}
            </button>
          </div>
        </Modal>
      );
    default:
      return null;
  }
}
