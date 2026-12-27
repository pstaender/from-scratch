import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { BACKDROP_LIBRARY, SPRITE_LIBRARY, artSvg, spriteCostume } from '../assets/library';
import { CATEGORIES } from '../blocks/palette';
import { newTarget } from '../model/factory';
import { applyProc } from '../model/procs';
import { uid, uniqueName, type ProcDef, type ProcPart, type Project } from '../model/types';
import { SOUND_LIBRARY, SOUND_RATE } from '../sound/library';
import { deleteProject, listProjects } from '../store/db';
import { addCostume, addSound, addSprite, createData, currentTarget, openProject, unsaved, updateTarget, useApp, useTarget } from '../store/store';
import { audioContext } from '../vm/audio';
import { svgUrl } from '../vm/images';
import { closeDialog, openDialog, useDialog, type Dialog } from './dialogs';
import { makeSound } from './files';
import { IconButton } from './Icon';
import { startProject } from './actions';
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
      <form onSubmit={(e) => { e.preventDefault(); finish(value.trim() || null); }}>
        <label className="stacked">{d.label}<input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <Actions ok={t('OK')} onCancel={() => finish(null)} />
      </form>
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
      <form onSubmit={(e) => { e.preventDefault(); const problem = createData(what, name, forAll); if (problem) setError(problem); else closeDialog(); }}>
        <label className="stacked">{t(isList ? 'List name' : 'Variable name')}<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        {!target.isStage && (
          <fieldset className="choice">
            <label><input type="radio" checked={forAll} onChange={() => setForAll(true)} />{t('For all sprites')}</label>
            <label><input type="radio" checked={!forAll} onChange={() => setForAll(false)} />{t('For this sprite only')}</label>
          </fieldset>
        )}
        {error && <p className="error" role="alert">{error}</p>}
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
    setParts([...parts, { kind: 'arg', id: uid(), type, name: uniqueName(type === 'boolean' ? t('yes or no') : t('input'), args.map((a) => a.name)) }]);
  const edit = (i: number, text: string) => setParts(parts.map((p, j) => (j !== i ? p : p.kind === 'label' ? { ...p, text } : { ...p, name: text })));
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
    updateTarget(target.id, (now) => applyProc(now, { id: proc?.id ?? uid(), parts: clean, warp }, { id: uid(), x: 60, y }));
    closeDialog();
  };
  return (
    <Modal title={t(proc ? 'Edit Block' : 'Make a Block')} wide>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="proc-preview" style={{ background: CATEGORIES.myblocks.primary }}>
          {parts.map((p, i) => (
            <span key={p.kind === 'arg' ? p.id : i} className={p.kind === 'label' ? 'part label' : `part ${p.type}`}>
              <input
                aria-label={p.kind === 'label' ? t('Label') : t('Input name')} autoFocus={i === 0}
                value={p.kind === 'label' ? p.text : p.name} size={Math.max(4, (p.kind === 'label' ? p.text : p.name).length)}
                onChange={(e) => edit(i, e.target.value)}
              />
              {parts.length > 1 && <button type="button" aria-label={t('Remove')} onClick={() => setParts(parts.filter((_, j) => j !== i))}>×</button>}
            </span>
          ))}
        </div>
        <div className="row">
          <button type="button" className="secondary" onClick={() => add('string')}>{t('Add input (number or text)')}</button>
          <button type="button" className="secondary" onClick={() => add('boolean')}>{t('Add input (yes / no)')}</button>
          <button type="button" className="secondary" onClick={() => setParts([...parts, { kind: 'label', text: t('label') }])}>{t('Add label')}</button>
        </div>
        <label className="check"><input type="checkbox" checked={warp} onChange={(e) => setWarp(e.target.checked)} />{t('Run without screen refresh')}</label>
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
      <form onSubmit={(e) => { e.preventDefault(); closeDialog(); void startProject(name.trim() || t('Untitled'), !risky || saveFirst); }}>
        <label className="stacked">{t('Project name')}<input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <p className="warning">{risky ? t('The new project replaces "{{name}}", which has changes that are not saved.', { name: old }) : t('The new project replaces "{{name}}" in the editor. "{{name}}" stays available under File → My projects.', { name: old })}</p>
        {risky && <label className="check"><input type="checkbox" checked={saveFirst} onChange={(e) => setSaveFirst(e.target.checked)} />{t('Save "{{name}}" first', { name: old })}</label>}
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
      {list?.length === 0 && <p>{t('Nothing saved yet. Projects are saved in this browser as you work.')}</p>}
      <ul className="projects">
        {list?.map((p) => (
          <li key={p.id}>
            <button className="open" onClick={() => { closeDialog(); if (p.id !== current) void openProject(p, 'stored'); }}>
              <strong>{p.name}</strong>
              <small>{p.id === current ? t('Open now') : new Date(p.updatedAt).toLocaleString(i18n.language)}</small>
            </button>
            {p.id !== current && (
              <IconButton icon="trash" label={t('Delete {{name}}', { name: p.name })} onClick={() => { if (confirm(t('Delete "{{name}}"? This cannot be undone.', { name: p.name }))) void deleteProject(p.id).then(() => setList(list.filter((x) => x.id !== p.id))); }} />
            )}
          </li>
        ))}
      </ul>
      <div className="actions"><button className="primary" onClick={() => openDialog({ kind: 'new' })}>{t('New project…')}</button></div>
    </Modal>
  );
}

function LibraryDialog({ what }: { what: 'sprites' | 'costumes' | 'sounds' }) {
  const { t } = useTranslation();
  const target = useTarget();
  const done = (run: () => void) => () => { run(); closeDialog(); };
  if (what === 'sounds') {
    const preview = (samples: Float32Array) => {
      const ctx = audioContext();
      const buffer = ctx.createBuffer(1, samples.length, SOUND_RATE);
      buffer.getChannelData(0).set(samples);
      const node = new AudioBufferSourceNode(ctx, { buffer });
      node.connect(ctx.destination);
      void ctx.resume();
      node.start();
    };
    return (
      <Modal title={t('Choose a Sound')} wide>
        <div className="library">
          {SOUND_LIBRARY.map((s) => (
            <div key={s.name} className="card">
              <IconButton icon="play" label={t('Play {{name}}', { name: s.name })} onClick={() => preview(s.make())} />
              <button onClick={() => { const id = target.id; closeDialog(); void makeSound(s.name, s.make(), SOUND_RATE).then((x) => addSound(id, x)); }}>{s.name}</button>
            </div>
          ))}
        </div>
      </Modal>
    );
  }
  const backdrops = what === 'costumes' && target.isStage;
  const items = backdrops
    ? BACKDROP_LIBRARY.map((a) => ({ name: a.name, art: a, pick: () => addCostume(target.id, spriteCostume(a)) }))
    : what === 'costumes'
      ? SPRITE_LIBRARY.flatMap((s) => s.costumes).map((a) => ({ name: a.name, art: a, pick: () => addCostume(target.id, spriteCostume(a)) }))
      : SPRITE_LIBRARY.map((s) => ({
          name: s.name, art: s.costumes[0]!,
          pick: () => addSprite(newTarget(s.name, s.costumes.map(spriteCostume), { x: Math.round(Math.random() * 200 - 100), y: Math.round(Math.random() * 120 - 60) })),
        }));
  return (
    <Modal title={t(what === 'sprites' ? 'Choose a Sprite' : backdrops ? 'Choose a Backdrop' : 'Choose a Costume')} wide>
      <div className="library">
        {items.map((i) => (
          <button key={i.name} className="card" onClick={done(i.pick)}><img src={svgUrl(artSvg(i.art))} alt="" />{i.name}</button>
        ))}
      </div>
    </Modal>
  );
}

export function Dialogs() {
  const { t } = useTranslation();
  const { dialog: d } = useDialog();
  switch (d?.kind) {
    case 'text': return <TextDialog key={d.title} d={d} />;
    case 'data': return <DataDialog what={d.what} />;
    case 'proc': return <ProcDialog proc={d.proc} />;
    case 'new': return <NewDialog />;
    case 'settings': return <SettingsDialog />;
    case 'projects': return <ProjectsDialog />;
    case 'library': return <LibraryDialog what={d.what} />;
    case 'warnings':
      return <Modal title={d.title}><ul className="warnings">{d.lines.map((l, i) => <li key={i}>{l}</li>)}</ul><div className="actions"><button className="primary" onClick={closeDialog}>{t('OK')}</button></div></Modal>;
    default: return null;
  }
}
