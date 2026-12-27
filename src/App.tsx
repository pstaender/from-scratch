import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import logo from '../logo/logo-text.svg';
import { version } from '../package.json';
import { BlocksPane } from './editor/BlocksPane';
import { CodePane } from './editor/CodePane';
import { targetName, type Text } from './i18n';
import { setMeta } from './store/db';
import {
  redo,
  set,
  setTab,
  renameSprite,
  setView,
  undo,
  update,
  useApp,
  useTarget,
  vm,
  type CodeView,
  type Tab,
} from './store/store';
import { useSettings, type Action } from './store/settings';
import { CostumesTab } from './paint/CostumesTab';
import { SoundsTab } from './sound/SoundsTab';
import { RUN, listenForShortcuts, openFile } from './ui/actions';
import { listenForScrub } from './ui/scrub';
import { Dialogs } from './ui/DialogHost';
import { askText, openDialog } from './ui/dialogs';
import { Icon, IconButton } from './ui/Icon';
import { REDO, UNDO, showCombo } from './ui/keys';
import { Field, SpritesPane } from './ui/Sprites';
import { StagePane } from './ui/Stage';
import { costumeUrl } from './vm/images';

function FileMenu() {
  const { t } = useTranslation();
  const shortcuts = useSettings((s) => s.shortcuts);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) =>
      (!(e instanceof KeyboardEvent) || e.key === 'Escape') &&
      !(e.type === 'pointerdown' && ref.current?.contains(e.target as Node)) &&
      setOpen(false);
    addEventListener('pointerdown', close);
    addEventListener('keydown', close);
    return () => {
      removeEventListener('pointerdown', close);
      removeEventListener('keydown', close);
    };
  }, [open]);
  const rename = () =>
    void askText(t('Username'), t('Used by the "username" block'), vm.username).then((n) => {
      if (n !== null) {
        vm.username = n;
        void setMeta('username', n);
      }
    });
  const items: [Text, () => void, Action?][] = [
    ['New project', RUN.newProject, 'newProject'],
    ['My projects', () => openDialog({ kind: 'projects' })],
    ['Open project file', () => void openFile()],
    ['Save', RUN.save, 'save'],
    ['Download project', RUN.download, 'download'],
    ['Export', () => openDialog({ kind: 'export' })],
    ['Set username', rename],
  ];
  return (
    <div className="menu" ref={ref}>
      <button aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        <Icon name="folder" />
        {t('File')}
      </button>
      {open && (
        <ul role="menu">
          {items.map(([label, run, action]) => (
            <li key={label} role="none">
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  run();
                }}
              >
                {t(label)}
                {action && shortcuts[action] && <kbd dir="ltr">{showCombo(shortcuts[action])}</kbd>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CodeTab() {
  const { t } = useTranslation();
  const locale = useSettings((s) => s.locale);
  const view = useApp((s) => s.view);
  const split = useApp((s) => s.split);
  const target = useTarget();
  const views: [CodeView, string][] = [
    ['blocks', t('Blocks')],
    ['js', 'JavaScript'],
    ['py', 'Python'],
  ];
  return (
    <div className="code-tab">
      <div className="view-bar">
        <div className="segmented" role="group" aria-label={t('Show scripts as')}>
          {views.map(([id, label]) => (
            <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </div>
        {view !== 'blocks' && (
          <button className="toggle" aria-pressed={split} onClick={() => set({ split: !split })}>
            <Icon name="split" />
            {t('Side by side')}
          </button>
        )}
        <span className="spacer" />
        <div className="coding" title={targetName(target)}>
          <img src={costumeUrl(target.costumes[target.costume] ?? target.costumes[0]!)} alt="" draggable={false} />
          <Field
            key={target.id}
            label={t(target.isStage ? 'Stage' : 'Sprite')}
            value={targetName(target)}
            onCommit={(v) => renameSprite(target.id, v)}
          />
        </div>
      </div>
      <div className={split ? 'panes split' : 'panes'}>
        {/* Blockly fixes texts and writing direction when it starts, so a new language needs a new workspace. */}
        {(view === 'blocks' || split) && <BlocksPane key={locale} />}
        {view !== 'blocks' && <CodePane key={`${view}:${target.id}`} lang={view} />}
      </div>
    </div>
  );
}

export function App() {
  const { t } = useTranslation();
  const { ready, tab, saved, notice, stageSize, brokenCode, canUndo, canRedo } = useApp();
  const name = useApp((s) => s.project.name);
  const target = useTarget();
  useEffect(() => {
    document.title = `${name} – From Scratch`;
  }, [name]);
  useEffect(() => (ready ? listenForShortcuts() : undefined), [ready]);
  useEffect(() => listenForScrub(), []);
  if (!ready) return <div className="loading">{t('Loading…')}</div>;
  const tabs: [Tab, string, 'blocks' | 'brush' | 'sound'][] = [
    ['code', t('Code'), 'blocks'],
    ['costumes', target.isStage ? t('Backdrops') : t('Costumes'), 'brush'],
    ['sounds', t('Sounds'), 'sound'],
  ];
  const status = {
    saved: t('Saved in this browser'),
    saving: t('Saving…'),
    quiet: '',
    unsaved: t('Not saved'),
    error: t('Could not save. Download a copy from the File menu.'),
  }[saved];
  return (
    <div
      className={`app stage-${stageSize}`}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const f = e.dataTransfer.files[0];
        if (f && /\.(sb3|fscratch)$/i.test(f.name)) {
          e.preventDefault();
          void openFile(f);
        }
      }}
    >
      <header className="top-bar">
        <span className="brand">
          <img src={logo} alt="From Scratch" />
          <small>{version.replace('-', ' ')}</small>
        </span>
        <FileMenu />
        <span className="undo-buttons">
          <IconButton icon="undo" label={t('Undo')} keys={UNDO} disabled={!canUndo || brokenCode} onClick={undo} />
          <IconButton icon="redo" label={t('Redo')} keys={REDO} disabled={!canRedo || brokenCode} onClick={redo} />
        </span>
        <Field label={t('Project name')} value={name} onCommit={(v) => update({ name: v.trim() || t('Untitled') })} />
        <span className={`saved ${saved}`} role="status">
          {status}
        </span>
        <IconButton icon="settings" label={t('Settings')} onClick={() => openDialog({ kind: 'settings' })} />
      </header>
      <main>
        <section className="editor" aria-label={t('Editor')}>
          <div className="tabs" role="tablist">
            {tabs.map(([id, label, icon]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                <Icon name={icon} />
                {label}
              </button>
            ))}
          </div>
          <div className="tab-body" role="tabpanel">
            {tab === 'code' && <CodeTab />}
            {tab === 'costumes' && <CostumesTab key={target.id} />}
            {tab === 'sounds' && <SoundsTab key={target.id} />}
          </div>
        </section>
        <aside className="side">
          <StagePane />
          <SpritesPane />
        </aside>
      </main>
      {notice && (
        <div className="notice" role="alert">
          {notice}
          <button onClick={() => set({ notice: null })}>{t('OK')}</button>
        </div>
      )}
      <Dialogs />
    </div>
  );
}
