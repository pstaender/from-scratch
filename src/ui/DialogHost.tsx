import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BACKDROP_LIBRARY, SPRITE_LIBRARY, artSvg, spriteCostume } from '../assets/library';
import { CATEGORIES } from '../blocks/palette';
import { newProject, newTarget } from '../model/factory';
import { applyProc } from '../model/procs';
import { uid, uniqueName, type ProcDef, type ProcPart, type Project } from '../model/types';
import { SOUND_LIBRARY, SOUND_RATE } from '../sound/library';
import { deleteProject, listProjects } from '../store/db';
import { addCostume, addSound, addSprite, createData, currentTarget, openProject, updateTarget, useApp, useTarget } from '../store/store';
import { audioContext } from '../vm/audio';
import { svgUrl } from '../vm/images';
import { closeDialog, useDialog, type Dialog } from './dialogs';
import { makeSound } from './files';
import { IconButton } from './Icon';

function Modal({ title, wide, onClose = closeDialog, children }: { title: string; wide?: boolean; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
const Actions = ({ ok, onCancel = closeDialog }: { ok: string; onCancel?: () => void }) => (
  <div className="actions">
    <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
    <button type="submit" className="primary">{ok}</button>
  </div>
);

function TextDialog({ d }: { d: Dialog & { kind: 'text' } }) {
  const [value, setValue] = useState(d.value);
  const finish = (v: string | null) => {
    closeDialog();
    d.done(v);
  };
  return (
    <Modal title={d.title} onClose={() => finish(null)}>
      <form onSubmit={(e) => { e.preventDefault(); finish(value.trim() || null); }}>
        <label className="stacked">{d.label}<input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <Actions ok="OK" onCancel={() => finish(null)} />
      </form>
    </Modal>
  );
}

function DataDialog({ what }: { what: 'variables' | 'lists' }) {
  const target = useTarget();
  const [name, setName] = useState('');
  const [forAll, setForAll] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const noun = what === 'variables' ? 'Variable' : 'List';
  return (
    <Modal title={`New ${noun}`}>
      <form onSubmit={(e) => { e.preventDefault(); const problem = createData(what, name, forAll); if (problem) setError(problem); else closeDialog(); }}>
        <label className="stacked">{noun} name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        {!target.isStage && (
          <fieldset className="choice">
            <label><input type="radio" checked={forAll} onChange={() => setForAll(true)} />For all sprites</label>
            <label><input type="radio" checked={!forAll} onChange={() => setForAll(false)} />For this sprite only</label>
          </fieldset>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <Actions ok="Create" />
      </form>
    </Modal>
  );
}

function ProcDialog({ proc }: { proc: ProcDef | null }) {
  const [parts, setParts] = useState<ProcPart[]>(proc?.parts ?? [{ kind: 'label', text: 'block name' }]);
  const [warp, setWarp] = useState(proc?.warp ?? false);
  const args = parts.filter((p) => p.kind === 'arg');
  const add = (type: 'string' | 'boolean') =>
    setParts([...parts, { kind: 'arg', id: uid(), type, name: uniqueName(type === 'boolean' ? 'yes or no' : 'input', args.map((a) => a.name)) }]);
  const edit = (i: number, text: string) => setParts(parts.map((p, j) => (j !== i ? p : p.kind === 'label' ? { ...p, text } : { ...p, name: text })));
  const save = () => {
    const taken: string[] = [];
    const clean = parts.flatMap((p): ProcPart[] => {
      if (p.kind === 'label') return p.text.trim() ? [{ ...p, text: p.text.trim() }] : [];
      const name = uniqueName(p.name.trim() || 'input', taken);
      taken.push(name);
      return [{ ...p, name }];
    });
    if (!clean.some((p) => p.kind === 'label')) clean.unshift({ kind: 'label', text: 'block' });
    const t = currentTarget(useApp.getState());
    const y = 40 + Math.max(0, ...t.scripts.map((s) => s.y + 160));
    updateTarget(t.id, (now) => applyProc(now, { id: proc?.id ?? uid(), parts: clean, warp }, { id: uid(), x: 60, y }));
    closeDialog();
  };
  return (
    <Modal title={proc ? 'Edit Block' : 'Make a Block'} wide>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="proc-preview" style={{ background: CATEGORIES.myblocks.primary }}>
          {parts.map((p, i) => (
            <span key={p.kind === 'arg' ? p.id : i} className={p.kind === 'label' ? 'part label' : `part ${p.type}`}>
              <input
                aria-label={p.kind === 'label' ? 'Label' : 'Input name'} autoFocus={i === 0}
                value={p.kind === 'label' ? p.text : p.name} size={Math.max(4, (p.kind === 'label' ? p.text : p.name).length)}
                onChange={(e) => edit(i, e.target.value)}
              />
              {parts.length > 1 && <button type="button" aria-label="Remove" onClick={() => setParts(parts.filter((_, j) => j !== i))}>×</button>}
            </span>
          ))}
        </div>
        <div className="row">
          <button type="button" className="secondary" onClick={() => add('string')}>Add input (number or text)</button>
          <button type="button" className="secondary" onClick={() => add('boolean')}>Add input (yes / no)</button>
          <button type="button" className="secondary" onClick={() => setParts([...parts, { kind: 'label', text: 'label' }])}>Add label</button>
        </div>
        <label className="check"><input type="checkbox" checked={warp} onChange={(e) => setWarp(e.target.checked)} />Run without screen refresh</label>
        <Actions ok={proc ? 'Save' : 'Create'} />
      </form>
    </Modal>
  );
}

function ProjectsDialog() {
  const [list, setList] = useState<Project[] | null>(null);
  const current = useApp((s) => s.project.id);
  useEffect(() => void listProjects().then(setList), []);
  return (
    <Modal title="My projects" wide>
      {list?.length === 0 && <p>Nothing saved yet. Projects are saved in this browser as you work.</p>}
      <ul className="projects">
        {list?.map((p) => (
          <li key={p.id}>
            <button className="open" onClick={() => { closeDialog(); if (p.id !== current) void openProject(p); }}>
              <strong>{p.name}</strong>
              <small>{p.id === current ? 'Open now' : new Date(p.updatedAt).toLocaleString()}</small>
            </button>
            {p.id !== current && (
              <IconButton icon="trash" label={`Delete ${p.name}`} onClick={() => { if (confirm(`Delete "${p.name}"? This cannot be undone.`)) void deleteProject(p.id).then(() => setList(list.filter((x) => x.id !== p.id))); }} />
            )}
          </li>
        ))}
      </ul>
      <div className="actions"><button className="primary" onClick={() => { closeDialog(); void openProject(newProject()); }}>New project</button></div>
    </Modal>
  );
}

function LibraryDialog({ what }: { what: 'sprites' | 'costumes' | 'sounds' }) {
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
      <Modal title="Choose a Sound" wide>
        <div className="library">
          {SOUND_LIBRARY.map((s) => (
            <div key={s.name} className="card">
              <IconButton icon="play" label={`Play ${s.name}`} onClick={() => preview(s.make())} />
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
    <Modal title={what === 'sprites' ? 'Choose a Sprite' : backdrops ? 'Choose a Backdrop' : 'Choose a Costume'} wide>
      <div className="library">
        {items.map((i) => (
          <button key={i.name} className="card" onClick={done(i.pick)}><img src={svgUrl(artSvg(i.art))} alt="" />{i.name}</button>
        ))}
      </div>
    </Modal>
  );
}

export function Dialogs() {
  const { dialog: d } = useDialog();
  switch (d?.kind) {
    case 'text': return <TextDialog key={d.title} d={d} />;
    case 'data': return <DataDialog what={d.what} />;
    case 'proc': return <ProcDialog proc={d.proc} />;
    case 'projects': return <ProjectsDialog />;
    case 'library': return <LibraryDialog what={d.what} />;
    case 'warnings':
      return <Modal title={d.title}><ul className="warnings">{d.lines.map((l, i) => <li key={i}>{l}</li>)}</ul><div className="actions"><button className="primary" onClick={closeDialog}>OK</button></div></Modal>;
    default: return null;
  }
}
