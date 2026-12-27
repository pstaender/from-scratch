import { create } from 'zustand';
import { SPRITE_MENUS } from '../blocks/menus';
import { SPEC_BY_OP } from '../blocks/spec';
import { t as tr } from '../i18n';
import { newProject } from '../model/factory';
import {
  cloneBlocks,
  uid,
  uniqueName,
  walk,
  type Costume,
  type Monitor,
  type Project,
  type Sound,
  type Target,
} from '../model/types';
import { VM } from '../vm/vm';
import * as db from './db';
import { EditHistory } from './history';
import { MAX_KEEP, changeSettings, useSettings } from './settings';

export type Tab = 'code' | 'costumes' | 'sounds';
/** How the code area is shown. */
export type CodeView = 'blocks' | 'js' | 'py';
export type StageSize = 'small' | 'large' | 'full';

interface AppState {
  ready: boolean;
  project: Project;
  targetId: string;
  tab: Tab;
  view: CodeView;
  /** Blocks and code side by side. */
  split: boolean;
  stageSize: StageSize;
  /** `quiet`: nothing to report, such as while or after a program runs. `unsaved`: autosave is off. */
  saved: 'saved' | 'saving' | 'quiet' | 'unsaved' | 'error';
  /** Unfinished code that does not compile yet, so leaving would lose it. */
  brokenCode: boolean;
  /** Block to reveal in the code pane. */
  reveal: string | null;
  notice: string | null;
  canUndo: boolean;
  canRedo: boolean;
}

export const vm = new VM();
const initial = newProject();

export const useApp = create<AppState>(() => ({
  ready: false,
  project: initial,
  targetId: initial.targets[1]!.id,
  tab: 'code',
  view: 'blocks',
  split: false,
  stageSize: 'large',
  saved: 'saved',
  brokenCode: false,
  reveal: null,
  notice: null,
  canUndo: false,
  canRedo: false,
}));
const get = useApp.getState;
export const set = useApp.setState;

export const currentTarget = (s: AppState): Target =>
  s.project.targets.find((t) => t.id === s.targetId) ?? s.project.targets[0]!;
export const useTarget = (): Target => useApp(currentTarget);

// ---- saving ----

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** There are edits that are not in storage yet. What a program changes while it runs does not count. */
let dirty = false;
let lastSave = 0;
/** With a limit of 0 projects nothing is stored, and downloading is the way to keep one. */
export const stores = (): boolean => useSettings.getState().keep > 0;
const autosave = (): boolean => useSettings.getState().autosave && stores();
/** Changes that would be lost now, because nobody saves them automatically. */
export const unsaved = (): boolean => dirty && !autosave();

async function flush(): Promise<boolean> {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!stores()) return false;
  const { project } = get();
  dirty = false;
  try {
    await db.saveProject(project);
    await db.setMeta('current', project.id);
    lastSave = Date.now();
    await prune();
    if (get().project === project || vm.running) set({ saved: 'saved' });
    return true;
  } catch (e) {
    console.error(e);
    dirty = true;
    set({ saved: 'error' });
    return false;
  }
}
/** The stored projects beyond a limit, those edited longest ago. The open one is the last to go. */
async function surplus(keep: number): Promise<Project[]> {
  // Projects hold all their pictures and sounds, so look at them only when there are too many.
  if ((await db.storedIds()).length <= keep) return [];
  const { id } = get().project;
  const all = await db.listProjects();
  return [...all.filter((p) => p.id === id), ...all.filter((p) => p.id !== id)].slice(keep);
}
async function prune(): Promise<void> {
  for (const { id } of await surplus(useSettings.getState().keep)) {
    await db.deleteProject(id);
    // From now on it exists in this window only.
    if (id === get().project.id) dirty = true;
  }
}
/** Changes how many projects are stored. False when the user wants to keep those that would be deleted. */
export async function limitProjects(keep: number): Promise<boolean> {
  const names = (await surplus(keep)).map((p) => `"${p.name}"`);
  const some = names.slice(0, 10).join(', ') + (names.length > 10 ? ', …' : '');
  if (names.length && !confirm(tr('This deletes projects from this browser: {{names}}. Continue?', { names: some })))
    return false;
  changeSettings({ keep });
  await prune();
  if (dirty) scheduleSave();
  return true;
}
/** Without storage, a downloaded project counts as saved. */
export function downloaded(): void {
  if (stores()) return;
  dirty = false;
  scheduleSave();
}
/** Saves shortly after the last edit, but never while a program is running or autosave is off. */
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!dirty || !autosave() || vm.running) {
    // While running, leave "Saved" up for a moment after saving by hand.
    if (!vm.running || Date.now() - lastSave > 1500) set({ saved: dirty && !autosave() ? 'unsaved' : 'quiet' });
    return;
  }
  set({ saved: 'saving' });
  saveTimer = setTimeout(() => void flush(), 600);
}
let wasRunning = false;
function onThreads(): void {
  if (vm.running === wasRunning) return;
  wasRunning = vm.running;
  // At the start this picks up a sprite dragged a moment ago, at the end the last steps of the program.
  pullLive(!vm.running);
  if (vm.running) {
    // Edits made just before the start are stored once, up front.
    if (dirty && autosave()) void flush();
  } else if (dirty) scheduleSave(); // Edits made while it was running.
}
const history = new EditHistory();
interface CommitOptions {
  byProgram?: boolean;
  /** Quick edits with the same key are undone together. */
  key?: string | undefined;
  /** Not a step of its own, such as choosing a costume. */
  quiet?: boolean;
  /** Changes to what is shown, made at the same moment. */
  show?: Partial<Pick<AppState, 'targetId' | 'tab'>>;
}
function commit(project: Project, { byProgram = false, key, quiet = byProgram, show }: CommitOptions = {}): void {
  let next: Project = { ...project, updatedAt: Date.now() };
  if (!quiet) history.record(get().project, next, key);
  if (vm.sync(next)) {
    // Edited blocks ran again. What they changed belongs to this edit and is no step of its own in the history.
    next = vm.snapshot();
    vm.sync(next);
  }
  if (!byProgram) dirty = true;
  set({ project: next, ...show, canUndo: history.canUndo, canRedo: history.canRedo });
  scheduleSave();
}
/** The project with the live values of a program. Every edit starts from here, so that it never rolls them back. */
function live(): Project {
  pullLive();
  return get().project;
}

/** Takes back the last edit (-1) or makes it again (1), and shows where. */
function travel(by: -1 | 1): void {
  settle();
  const { brokenCode, targetId, tab } = get();
  if (brokenCode) return;
  const step = history.travel(by, get().project, targetId);
  if (!step) return;
  const { project, place } = step;
  const at = place?.targetId ?? targetId;
  commit(project, {
    quiet: true,
    show: {
      targetId: project.targets.some((t) => t.id === at) ? at : project.targets.at(-1)!.id,
      tab: place?.tab ?? tab,
    },
  });
}
export const undo = (): void => travel(-1);
export const redo = (): void => travel(1);

// ---- saving by hand ----

const settlers = new Set<() => void>();
/** Registers an editor that holds back changes for a moment, so that saving can ask for them. */
export function onSettle(finish: () => void): () => void {
  settlers.add(finish);
  return () => void settlers.delete(finish);
}
/** Brings everything typed or moved so far into the project. */
export function settle(): void {
  const { activeElement } = document;
  if (activeElement instanceof HTMLInputElement && activeElement.closest('.field')) activeElement.blur();
  for (const finish of settlers) finish();
  pullLive();
}
export async function saveNow(): Promise<void> {
  settle();
  if (!stores())
    return set({ notice: tr('Storing projects is turned off in the settings. Download the project to keep it.') });
  await flush();
  if (get().brokenCode) set({ notice: tr('Your code has errors, so the latest code changes are not saved.') });
}

/** Copies positions, variables and so on from the running project into the saved one. */
function pullLive(byProgram = vm.running): void {
  const now = vm.snapshot();
  if (now !== get().project) commit(now, { byProgram, key: 'stage' });
}

export async function boot(): Promise<void> {
  let project: Project | undefined;
  try {
    const id = useSettings.getState().remember ? await db.getMeta('current') : undefined;
    project = id ? await db.loadProject(id) : undefined;
    // Before there was a limit, people may have stored more. Keep all of those.
    if (!(await db.getMeta('limited'))) {
      const { length } = await db.storedIds();
      if (length > useSettings.getState().keep && stores()) changeSettings({ keep: Math.min(MAX_KEEP, length) });
      await db.setMeta('limited', 'yes');
    }
    vm.username = (await db.getMeta('username')) ?? '';
  } catch (e) {
    console.error('Storage is not available', e);
  }
  show(project ?? initial, project ? 'saved' : autosave() ? 'quiet' : 'unsaved');
  set({ ready: true });
  vm.onMonitor = (op, param, actor, visible) => setMonitor(op, param, actor.def.id, visible, true);
  vm.start();
  setInterval(() => pullLive(), 250);
  vm.on('threads', onThreads);
  // Leaving the page is the one time a running project is stored, and only when it has been edited.
  const leave = () => dirty && autosave() && void flush();
  addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', () => document.hidden && leave());
  addEventListener('beforeunload', (e) => unsaved() && e.preventDefault());
  useSettings.subscribe(
    (s, before) => (s.autosave !== before.autosave || s.keep !== before.keep) && dirty && scheduleSave(),
  );
}

function show(project: Project, saved: AppState['saved']): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  dirty = false;
  history.clear();
  vm.load(project);
  set({
    project,
    targetId: (project.targets[1] ?? project.targets[0]!).id,
    saved,
    brokenCode: false,
    tab: 'code',
    canUndo: false,
    canRedo: false,
  });
}

/** False when the user decides to stay with code that has errors. */
export function mayLeaveCode(): boolean {
  if (!get().brokenCode) return true;
  if (
    !confirm(
      tr('Your code still has errors, so the blocks have not been updated. Leave and lose the latest code changes?'),
    )
  )
    return false;
  set({ brokenCode: false });
  return true;
}

/** Replaces the open project. False when the user decides to stay. `discard`: they already agreed to lose changes. */
export async function openProject(
  project: Project,
  from: 'new' | 'stored' | 'file',
  discard = false,
): Promise<boolean> {
  settle();
  if (!mayLeaveCode()) return false;
  let safe = discard || !dirty;
  if (!safe && autosave()) safe = await flush();
  if (
    !safe &&
    !confirm(tr('"{{name}}" has changes that are not saved. Continue and lose them?', { name: get().project.name }))
  )
    return false;
  show(project, from === 'stored' ? 'saved' : 'unsaved');
  if (autosave()) await flush();
  else if (from === 'stored') await db.setMeta('current', project.id);
  else dirty = from === 'file' && stores();
  return true;
}

let sizeBefore: StageSize = 'large';
export function toggleFullScreen(): void {
  const { stageSize } = get();
  if (stageSize !== 'full') sizeBefore = stageSize;
  set({ stageSize: stageSize === 'full' ? sizeBefore : 'full' });
}

// ---- edits ----

export const update = (patch: Partial<Project>, byProgram = false): void =>
  commit({ ...live(), ...patch }, { byProgram });

export function updateTarget(
  id: string,
  patch: Partial<Target> | ((t: Target) => Partial<Target>),
  options?: Pick<CommitOptions, 'key' | 'quiet'>,
): void {
  const project = live();
  commit(
    {
      ...project,
      targets: project.targets.map((t) =>
        t.id === id ? { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } : t,
      ),
    },
    options,
  );
}

export function selectTarget(id: string): void {
  if (id !== get().targetId && mayLeaveCode()) set({ targetId: id });
}
export function setTab(tab: Tab): void {
  if (tab !== get().tab && mayLeaveCode()) set({ tab });
}
export function setView(view: CodeView): void {
  if (view !== get().view && mayLeaveCode()) set({ view, ...(view === 'blocks' ? { split: false } : {}) });
}

export function addSprite(sprite: Target): void {
  const project = live();
  const t = {
    ...sprite,
    name: uniqueName(
      sprite.name,
      project.targets.map((x) => x.name),
    ),
  };
  commit({ ...project, targets: [...project.targets, t] });
  selectTarget(t.id);
}

export function duplicateSprite(id: string): void {
  const src = live().targets.find((t) => t.id === id);
  if (!src || src.isStage) return;
  const copy = structuredClone(src);
  // Fresh ids everywhere, so the copy has its own variables and custom blocks.
  const ids = new Map<string, string>();
  for (const x of [...copy.variables, ...copy.lists, ...copy.procs]) {
    ids.set(x.id, uid());
    x.id = ids.get(x.id)!;
  }
  copy.scripts = copy.scripts.map((s) => ({ ...s, blocks: cloneBlocks(s.blocks) }));
  for (const s of copy.scripts)
    walk(s.blocks, (b) => {
      for (const k of ['VARIABLE', 'LIST', 'PROC'])
        if (b.fields?.[k]) b.fields[k] = ids.get(b.fields[k]) ?? b.fields[k];
    });
  addSprite({ ...copy, id: uid(), x: src.x + 20, y: src.y - 20 });
}

export function deleteSprite(id: string): void {
  const project = live();
  const i = project.targets.findIndex((t) => t.id === id);
  if (i < 1) return;
  const targets = project.targets.filter((t) => t.id !== id);
  if (get().targetId === id) set({ targetId: (targets[i] ?? targets[i - 1]!).id, brokenCode: false });
  commit({ ...project, targets, monitors: project.monitors.filter((m) => m.targetId !== id) });
}

/** Renames a sprite and every dropdown that points at it. */
export function renameSprite(id: string, name: string): void {
  const project = live();
  const old = project.targets.find((t) => t.id === id);
  const clean = name.trim();
  const banned = ['Stage', 'myself', 'edge', 'mouse-pointer', 'random position'];
  if (!old || !clean || clean === old.name) return;
  if (old.isStage) {
    // Blocks and files always call it "Stage"; this is only what people see.
    const others = project.targets.filter((t) => t.id !== id).map((t) => t.name);
    const name = clean === tr('Stage') ? 'Stage' : uniqueName(clean, others);
    return updateTarget(id, { name });
  }
  const next = uniqueName(clean, [...banned, ...project.targets.filter((t) => t.id !== id).map((t) => t.name)]);
  const targets = project.targets.map((t) => {
    const scripts = structuredClone(t.scripts);
    let hit = false;
    for (const s of scripts)
      walk(s.blocks, (b) => {
        for (const [slot, arg] of Object.entries(SPEC_BY_OP.get(b.op)?.args ?? {}))
          if (arg.kind === 'menu' && SPRITE_MENUS.has(arg.menu) && b.inputs?.[slot] === old.name) {
            b.inputs[slot] = next;
            hit = true;
          }
      });
    return { ...t, ...(hit ? { scripts } : {}), ...(t.id === id ? { name: next } : {}) };
  });
  commit({ ...project, targets });
}

/** The order of the sprites is also their layer: each one covers those before it. */
export function reorderSprites(from: string, to: string, key?: string): void {
  const project = live();
  const [stage, ...rest] = project.targets;
  const a = rest.findIndex((t) => t.id === from);
  const b = rest.findIndex((t) => t.id === to);
  if (a < 0 || b < 0 || a === b) return;
  rest.splice(b, 0, ...rest.splice(a, 1));
  commit({ ...project, targets: [stage!, ...rest] }, { key });
}

/** Puts a sprite on a layer, counted from 1 at the back. */
export function setLayer(id: string, layer: number): void {
  const sprites = get().project.targets.slice(1);
  const at = Math.max(1, Math.min(sprites.length, Math.round(layer)));
  reorderSprites(id, sprites[at - 1]!.id, `layer ${id}`);
}

// ---- costumes and sounds ----

export const addCostume = (targetId: string, costume: Costume): void => addCostumes(targetId, [costume]);
export const selectCostume = (targetId: string, costume: number): void =>
  updateTarget(targetId, { costume }, { quiet: true });
/** Selects the first of them. */
export function addCostumes(targetId: string, added: Costume[]): void {
  updateTarget(targetId, (t) => {
    const costumes = [...t.costumes];
    for (const c of added)
      costumes.push({
        ...c,
        name: uniqueName(
          c.name,
          costumes.map((x) => x.name),
        ),
      });
    return { costumes, costume: t.costumes.length };
  });
}
export const updateCostume = (targetId: string, id: string, patch: Partial<Costume>): void =>
  updateTarget(targetId, (t) => ({ costumes: t.costumes.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
export const addSound = (targetId: string, sound: Sound): void =>
  updateTarget(targetId, (t) => ({
    sounds: [
      ...t.sounds,
      {
        ...sound,
        name: uniqueName(
          sound.name,
          t.sounds.map((s) => s.name),
        ),
      },
    ],
  }));
export const updateSound = (targetId: string, id: string, patch: Partial<Sound>): void =>
  updateTarget(targetId, (t) => ({ sounds: t.sounds.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));

/** Moves one entry of a list to another place, for drag and drop. */
export const moveItem = <T>(list: readonly T[], from: number, to: number): T[] => {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
};

// ---- variables ----

/** Whose list a variable or list lives in: the sprite itself or the stage. */
export const ownerOf = (project: Project, target: Target, id: string): Target =>
  [...target.variables, ...target.lists].some((v) => v.id === id) ? target : project.targets[0]!;

export function createData(kind: 'variables' | 'lists', name: string, forAll: boolean): string | null {
  const { project } = get();
  const target = currentTarget(get());
  const clean = name.trim();
  if (!clean) return tr('Give it a name.');
  const visible = forAll ? project.targets : [target, project.targets[0]!];
  if (visible.some((t) => t[kind].some((v) => v.name === clean)))
    return tr('"{{name}}" already exists.', { name: clean });
  const owner = forAll ? project.targets[0]! : target;
  const id = uid();
  history.together(() => {
    updateTarget(owner.id, (t) =>
      kind === 'variables'
        ? { variables: [...t.variables, { id, name: clean, value: 0 }] }
        : { lists: [...t.lists, { id, name: clean, value: [] }] },
    );
    setMonitor(kind === 'variables' ? 'data_variable' : 'data_list', id, owner.id, true);
  });
  return null;
}

export function renameData(kind: 'variables' | 'lists', id: string, name: string): string | null {
  const { project } = get();
  const clean = name.trim();
  const owner = project.targets.find((t) => t[kind].some((v) => v.id === id));
  if (!owner || !clean) return tr('Give it a name.');
  if (
    project.targets.some(
      (t) => (t === owner || t.isStage || owner.isStage) && t[kind].some((v) => v.id !== id && v.name === clean),
    )
  )
    return tr('"{{name}}" already exists.', { name: clean });
  updateTarget(owner.id, (t) =>
    kind === 'variables'
      ? { variables: t.variables.map((v) => (v.id === id ? { ...v, name: clean } : v)) }
      : { lists: t.lists.map((v) => (v.id === id ? { ...v, name: clean } : v)) },
  );
  return null;
}

/** Deletes a variable or list along with every block that uses it. */
export function deleteData(id: string): void {
  type Blocks = Target['scripts'][number]['blocks'];
  const uses = (b: Blocks[number]) => b.fields?.VARIABLE === id || b.fields?.LIST === id;
  const prune = (blocks: Blocks): Blocks =>
    blocks
      .filter((b) => !uses(b))
      .map((b) => ({
        ...b,
        ...(b.inputs
          ? {
              inputs: Object.fromEntries(
                Object.entries(b.inputs).map(([k, v]) => [k, v && typeof v === 'object' ? (prune([v])[0] ?? '') : v]),
              ),
            }
          : {}),
        ...(b.stacks ? { stacks: Object.fromEntries(Object.entries(b.stacks).map(([k, s]) => [k, prune(s)])) } : {}),
      }));
  const project = live();
  commit({
    ...project,
    monitors: project.monitors.filter((m) => m.param !== id),
    targets: project.targets.map((t) => {
      let hit = false;
      for (const s of t.scripts) walk(s.blocks, (b) => (hit ||= uses(b)));
      return {
        ...t,
        variables: t.variables.filter((v) => v.id !== id),
        lists: t.lists.filter((v) => v.id !== id),
        ...(hit
          ? { scripts: t.scripts.map((s) => ({ ...s, blocks: prune(s.blocks) })).filter((s) => s.blocks.length) }
          : {}),
      };
    }),
  });
}

// ---- monitors ----

const isData = (op: string): boolean => op === 'data_variable' || op === 'data_list';

export function findMonitor(project: Project, op: string, param: string, targetId: string): Monitor | undefined {
  return project.monitors.find(
    (m) =>
      m.op === op &&
      m.param === param &&
      (isData(op) || SPEC_BY_OP.get(op)?.only !== 'sprite' || m.targetId === targetId),
  );
}
export function setMonitor(op: string, param: string, targetId: string, visible: boolean, byProgram = false): void {
  const { project } = get();
  const found = findMonitor(project, op, param, targetId);
  if (!!found === visible) return;
  if (found) return update({ monitors: project.monitors.filter((m) => m !== found) }, byProgram);
  const owner = isData(op)
    ? (project.targets.find((t) => [...t.variables, ...t.lists].some((v) => v.id === param))?.id ?? targetId)
    : targetId;
  // First free spot down the left side.
  let y = 5;
  while (project.monitors.some((m) => m.x < 80 && Math.abs(m.y - y) < 24)) y += 27;
  update(
    {
      monitors: [
        ...project.monitors,
        { id: uid(), op, param, targetId: owner, mode: 'normal', min: 0, max: 100, x: 5, y: y > 330 ? 5 : y },
      ],
    },
    byProgram,
  );
}
export const updateMonitor = (id: string, patch: Partial<Monitor>): void =>
  update({ monitors: get().project.monitors.map((m) => (m.id === id ? { ...m, ...patch } : m)) });

export function setVariable(id: string, value: number): void {
  const owner = get().project.targets.find((t) => t.variables.some((v) => v.id === id));
  if (owner)
    updateTarget(owner.id, (t) => ({ variables: t.variables.map((v) => (v.id === id ? { ...v, value } : v)) }), {
      key: `slider ${id}`,
    });
}
