import { t } from '../i18n';
import { newProject } from '../model/factory';
import {
  downloaded,
  openProject,
  redo,
  stores,
  saveNow,
  set,
  settle,
  toggleFullScreen,
  undo,
  useApp,
  vm,
} from '../store/store';
import { useSettings, type Action } from '../store/settings';
import { openDialog, useDialog } from './dialogs';
import { exportProject, exportSb3File, exportSvgFiles, importProject, pickFiles } from './files';
import { REDO, UNDO, comboOf, editing } from './keys';

const complain = (e: unknown): void => {
  console.error(e);
  set({ notice: e instanceof Error ? e.message : t('This file cannot be opened.') });
};

export async function openFile(file?: File): Promise<void> {
  const f = file ?? (await pickFiles('.sb3,.fscratch'))[0];
  if (!f) return;
  try {
    const { project, warnings } = await importProject(f);
    if ((await openProject(project, 'file')) && warnings.length)
      openDialog({ kind: 'warnings', title: t('Opened, with a few gaps'), lines: warnings });
  } catch (e) {
    complain(e);
  }
}

/** For Scratch. What it does not know, such as pixel art, becomes something similar. */
export async function exportSb3(): Promise<void> {
  settle();
  try {
    await exportSb3File(useApp.getState().project);
    downloaded();
  } catch (e) {
    complain(e);
  }
}

/** The blocks as they lie in the editor, one drawing per sprite. */
export async function exportSvg(): Promise<void> {
  settle();
  try {
    if (!(await exportSvgFiles(useApp.getState().project))) set({ notice: t('There are no blocks to export yet.') });
  } catch (e) {
    complain(e);
  }
}

export function downloadProject(): void {
  settle();
  exportProject(useApp.getState().project);
  downloaded();
}

/** Starts an empty project once the dialog has been confirmed. */
export async function startProject(name: string, saveFirst: boolean): Promise<void> {
  if (saveFirst && stores()) await saveNow();
  await openProject(newProject(name), 'new', !saveFirst);
}

function startOrStop(): void {
  if (vm.running) return vm.stopAll();
  // Include what was typed or moved a moment ago.
  settle();
  vm.greenFlag();
}

export const RUN: Record<Action, () => void> = {
  run: startOrStop,
  save: () => void saveNow(),
  download: downloadProject,
  fullscreen: toggleFullScreen,
  newProject: () => openDialog({ kind: 'new' }),
};

/** Whether somebody is moving through the editor with the keyboard, where Enter and Space press what has the focus. */
let byKeyboard = false;
const pressBelongsTo = (el: EventTarget | null): boolean => {
  // In full screen it is a key of the game, like all the others.
  if (useApp.getState().stageSize === 'full') return true;
  if (!(el instanceof Element)) return false;
  // Open menus always take it. After a mouse click the focus stays behind on a button or block; that does not count.
  if (el.closest('[role="menu"], .blocklyDropDownDiv, .blocklyWidgetDiv')) return true;
  return byKeyboard && el !== document.body;
};

/** Listens for the shortcuts from the settings. Runs before anything else sees the key. */
export function listenForShortcuts(): () => void {
  const pointer = () => (byKeyboard = false);
  let spaceTaken = false;
  // Some browsers press the focused button only when Space is let go.
  const release = (e: KeyboardEvent) => {
    if (e.key !== ' ' || !spaceTaken) return;
    spaceTaken = false;
    e.preventDefault();
  };
  const key = (e: KeyboardEvent) => {
    // Arrow keys belong to the game while one is running.
    if (e.key === 'Tab' || (e.key.startsWith('Arrow') && !vm.running)) byKeyboard = true;
    const combo = comboOf(e);
    if (!combo) return;
    const travel = combo === UNDO ? undo : combo === REDO || combo === 'Mod+Y' ? redo : null;
    if (travel) {
      // Text fields and the code editor have their own. In full screen all keys belong to the game.
      if (editing(e.target) || useDialog.getState().dialog || useApp.getState().stageSize === 'full') return;
      e.preventDefault();
      e.stopPropagation();
      return travel();
    }
    const hit = Object.entries(useSettings.getState().shortcuts).find(([, c]) => c === combo);
    if (!hit) return;
    // Plain keys belong to the text being typed; combinations work everywhere.
    if (!/^(Mod|Alt)\+/.test(combo) && editing(e.target)) return;
    if ((combo === 'Enter' || combo === 'Space') && pressBelongsTo(e.target)) return;
    if (combo === 'Space') spaceTaken = true;
    e.preventDefault();
    // An open dialog gets the key itself, such as the one that records shortcuts.
    if (useDialog.getState().dialog) return;
    e.stopPropagation();
    if (!e.repeat) RUN[hit[0] as Action]();
  };
  addEventListener('pointerdown', pointer, true);
  addEventListener('keydown', key, true);
  addEventListener('keyup', release, true);
  return () => {
    removeEventListener('pointerdown', pointer, true);
    removeEventListener('keydown', key, true);
    removeEventListener('keyup', release, true);
  };
}
