import { t } from '../i18n';
import { newProject } from '../model/factory';
import { openProject, saveNow, set, settle, toggleFullScreen, useApp } from '../store/store';
import { useSettings, type Action } from '../store/settings';
import { openDialog, useDialog } from './dialogs';
import { exportSb3File, importProject, pickFiles } from './files';
import { comboOf, editing } from './keys';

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

export async function downloadSb3(): Promise<void> {
  settle();
  try {
    await exportSb3File(useApp.getState().project);
  } catch (e) {
    complain(e);
  }
}

/** Starts an empty project once the dialog has been confirmed. */
export async function startProject(name: string, saveFirst: boolean): Promise<void> {
  if (saveFirst) await saveNow();
  await openProject(newProject(name), 'new', !saveFirst);
}

export const RUN: Record<Action, () => void> = {
  save: () => void saveNow(),
  download: () => void downloadSb3(),
  fullscreen: toggleFullScreen,
  newProject: () => openDialog({ kind: 'new' }),
};

/** Listens for the shortcuts from the settings. Runs before anything else sees the key. */
export function listenForShortcuts(): () => void {
  const key = (e: KeyboardEvent) => {
    const combo = comboOf(e);
    if (!combo) return;
    const hit = Object.entries(useSettings.getState().shortcuts).find(([, c]) => c === combo);
    if (!hit) return;
    // Plain keys belong to the text being typed; combinations work everywhere.
    if (!/^(Mod|Alt)\+/.test(combo) && editing(e.target)) return;
    e.preventDefault();
    // An open dialog gets the key itself, such as the one that records shortcuts.
    if (useDialog.getState().dialog) return;
    e.stopPropagation();
    if (!e.repeat) RUN[hit[0] as Action]();
  };
  addEventListener('keydown', key, true);
  return () => removeEventListener('keydown', key, true);
}
