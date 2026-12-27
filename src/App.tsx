import { useEffect, useRef, useState } from 'react';
import { BlocksPane } from './editor/BlocksPane';
import { CodePane } from './editor/CodePane';
import { newProject } from './model/factory';
import { setMeta } from './store/db';
import { openProject, set, setTab, setView, update, useApp, useTarget, vm, type CodeView, type Tab } from './store/store';
import { CostumesTab } from './paint/CostumesTab';
import { SoundsTab } from './sound/SoundsTab';
import { Dialogs } from './ui/DialogHost';
import { askText, openDialog } from './ui/dialogs';
import { exportProject, importProject, pickFiles } from './ui/files';
import { Icon } from './ui/Icon';
import { Field, SpritesPane } from './ui/Sprites';
import { StagePane } from './ui/Stage';

async function openFile(file?: File): Promise<void> {
  const f = file ?? (await pickFiles('.sb3,.fscratch'))[0];
  if (!f) return;
  try {
    const { project, warnings } = await importProject(f);
    await openProject(project);
    if (warnings.length) openDialog({ kind: 'warnings', title: 'Opened, with a few gaps', lines: warnings });
  } catch (e) {
    console.error(e);
    set({ notice: e instanceof Error ? e.message : 'This file cannot be opened.' });
  }
}

function FileMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => (!(e instanceof KeyboardEvent) || e.key === 'Escape') && !(e.type === 'pointerdown' && ref.current?.contains(e.target as Node)) && setOpen(false);
    addEventListener('pointerdown', close);
    addEventListener('keydown', close);
    return () => {
      removeEventListener('pointerdown', close);
      removeEventListener('keydown', close);
    };
  }, [open]);
  const items: [string, () => void][] = [
    ['New project', () => void openProject(newProject())],
    ['My projects…', () => openDialog({ kind: 'projects' })],
    ['Open a file… (.sb3, .fscratch)', () => void openFile()],
    ['Save a copy to this computer', () => exportProject(useApp.getState().project)],
    ['Set username…', () => void askText('Username', 'Used by the "username" block', vm.username).then((n) => { if (n !== null) { vm.username = n; void setMeta('username', n); } })],
  ];
  return (
    <div className="menu" ref={ref}>
      <button aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}><Icon name="folder" />File</button>
      {open && <ul role="menu">{items.map(([label, run]) => <li key={label} role="none"><button role="menuitem" onClick={() => { setOpen(false); run(); }}>{label}</button></li>)}</ul>}
    </div>
  );
}

function CodeTab() {
  const view = useApp((s) => s.view);
  const split = useApp((s) => s.split);
  const pen = useApp((s) => s.project.extensions.includes('pen'));
  const target = useTarget();
  const views: [CodeView, string][] = [['blocks', 'Blocks'], ['js', 'JavaScript'], ['py', 'Python']];
  return (
    <div className="code-tab">
      <div className="view-bar">
        <div className="segmented" role="group" aria-label="Show scripts as">
          {views.map(([id, label]) => <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </div>
        {view !== 'blocks' && <button className="toggle" aria-pressed={split} onClick={() => set({ split: !split })}><Icon name="split" />Side by side</button>}
        <span className="spacer" />
        <button className="toggle" aria-pressed={pen} title="Pen blocks draw on the stage" onClick={() => update({ extensions: pen ? [] : ['pen'] })}><Icon name="brush" />Pen blocks</button>
      </div>
      <div className={split ? 'panes split' : 'panes'}>
        {(view === 'blocks' || split) && <BlocksPane />}
        {view !== 'blocks' && <CodePane key={`${view}:${target.id}`} lang={view} />}
      </div>
    </div>
  );
}

export function App() {
  const { ready, tab, saved, notice, stageSize } = useApp();
  const name = useApp((s) => s.project.name);
  const target = useTarget();
  useEffect(() => {
    document.title = `${name} – From Scratch`;
  }, [name]);
  if (!ready) return <div className="loading">Loading…</div>;
  const tabs: [Tab, string, 'puzzle' | 'brush' | 'sound'][] = [['code', 'Code', 'puzzle'], ['costumes', target.isStage ? 'Backdrops' : 'Costumes', 'brush'], ['sounds', 'Sounds', 'sound']];
  return (
    <div
      className={`app stage-${stageSize}`}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => { const f = e.dataTransfer.files[0]; if (f && /\.(sb3|fscratch)$/i.test(f.name)) { e.preventDefault(); void openFile(f); } }}
    >
      <header className="top-bar">
        <span className="brand"><img src="./icon.svg" alt="" />From Scratch</span>
        <FileMenu />
        <Field label="Project name" value={name} onCommit={(v) => update({ name: v.trim() || 'Untitled' })} />
        <span className={`saved ${saved}`} role="status">{{ saved: 'Saved in this browser', saving: 'Saving…', paused: 'Saves when the program stops', error: 'Could not save. Download a copy from the File menu.' }[saved]}</span>
      </header>
      <main>
        <section className="editor" aria-label="Editor">
          <div className="tabs" role="tablist">
            {tabs.map(([id, label, icon]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}><Icon name={icon} />{label}</button>)}
          </div>
          <div className="tab-body" role="tabpanel">
            {tab === 'code' && <CodeTab />}
            {tab === 'costumes' && <CostumesTab key={target.id} />}
            {tab === 'sounds' && <SoundsTab key={target.id} />}
          </div>
        </section>
        <aside className="side"><StagePane /><SpritesPane /></aside>
      </main>
      {notice && <div className="notice" role="alert">{notice}<button onClick={() => set({ notice: null })}>OK</button></div>}
      <Dialogs />
    </div>
  );
}
