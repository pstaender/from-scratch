import { create } from 'zustand';
import { SPRITE_MENUS } from '../blocks/menus';
import { SPEC_BY_OP } from '../blocks/spec';
import { newProject } from '../model/factory';
import { cloneBlocks, uid, uniqueName, walk, type Costume, type Monitor, type Project, type Sound, type Target } from '../model/types';
import { VM } from '../vm/vm';
import * as db from './db';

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
  /** `paused`: there are changes, but saving waits until the program stops. */
  saved: 'saved' | 'saving' | 'paused' | 'error';
  /** Unfinished code that does not compile yet, so leaving would lose it. */
  brokenCode: boolean;
  /** Block to reveal in the code pane. */
  reveal: string | null;
  notice: string | null;
}

export const vm = new VM();
const initial = newProject();

export const useApp = create<AppState>(() => ({
  ready: false, project: initial, targetId: initial.targets[1]!.id, tab: 'code', view: 'blocks', split: false,
  stageSize: 'large', saved: 'saved', brokenCode: false, reveal: null, notice: null,
}));
const get = useApp.getState;
export const set = useApp.setState;

export const currentTarget = (s: AppState): Target => s.project.targets.find((t) => t.id === s.targetId) ?? s.project.targets[0]!;
export const useTarget = (): Target => useApp(currentTarget);

// ---- saving ----

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** The project has changes that are not in storage yet. */
let dirty = false;
async function flush(): Promise<void> {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const { project } = get();
  dirty = false;
  try {
    await db.saveProject(project);
    await db.setMeta('current', project.id);
    if (get().project === project) set({ saved: 'saved' });
  } catch (e) {
    console.error(e);
    dirty = true;
    set({ saved: 'error' });
  }
}
/** Saves shortly after the last change, but never while a program is running. */
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (vm.running) return set({ saved: 'paused' });
  set({ saved: 'saving' });
  saveTimer = setTimeout(() => void flush(), 600);
}
function onThreads(): void {
  // Edits made just before the start are stored once, up front.
  if (vm.running) {
    if (saveTimer !== undefined) void flush();
  } else if (dirty) scheduleSave();
}
function commit(project: Project): void {
  const next = { ...project, updatedAt: Date.now() };
  vm.sync(next);
  dirty = true;
  set({ project: next });
  scheduleSave();
}

/** Copies positions, variables and so on from the running project into the saved one. */
function pullLive(): void {
  const live = vm.snapshot();
  if (live !== get().project) commit(live);
}

export async function boot(): Promise<void> {
  let project: Project | undefined;
  try {
    const id = await db.getMeta('current');
    project = id ? await db.loadProject(id) : undefined;
    vm.username = (await db.getMeta('username')) ?? '';
  } catch (e) {
    console.error('Storage is not available', e);
  }
  show(project ?? initial);
  set({ ready: true });
  vm.onMonitor = (op, param, actor, visible) => setMonitor(op, param, actor.def.id, visible);
  vm.start();
  setInterval(pullLive, 250);
  vm.on('threads', onThreads);
  // Leaving the page is the one time a running project is stored.
  addEventListener('pagehide', () => dirty && void flush());
  document.addEventListener('visibilitychange', () => document.hidden && dirty && void flush());
}

function show(project: Project): void {
  vm.load(project);
  set({ project, targetId: (project.targets[1] ?? project.targets[0]!).id, saved: 'saved', brokenCode: false, tab: 'code' });
}

/** False when the user decides to stay with code that has errors. */
export function mayLeaveCode(): boolean {
  if (!get().brokenCode) return true;
  if (!confirm('Your code still has errors, so the blocks have not been updated. Leave and lose the latest code changes?')) return false;
  set({ brokenCode: false });
  return true;
}

export async function openProject(project: Project): Promise<void> {
  if (!mayLeaveCode()) return;
  pullLive();
  await flush();
  show(project);
  await flush();
}

// ---- edits ----

export const update = (patch: Partial<Project>): void => commit({ ...get().project, ...patch });

export function updateTarget(id: string, patch: Partial<Target> | ((t: Target) => Partial<Target>)): void {
  // Take running values first, so an edit never rolls them back.
  const project = vm.snapshot();
  commit({ ...project, targets: project.targets.map((t) => (t.id === id ? { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } : t)) });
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
  const project = vm.snapshot();
  const t = { ...sprite, name: uniqueName(sprite.name, project.targets.map((x) => x.name)) };
  commit({ ...project, targets: [...project.targets, t] });
  selectTarget(t.id);
}

export function duplicateSprite(id: string): void {
  const src = vm.snapshot().targets.find((t) => t.id === id);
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
      for (const k of ['VARIABLE', 'LIST', 'PROC']) if (b.fields?.[k]) b.fields[k] = ids.get(b.fields[k]) ?? b.fields[k];
    });
  addSprite({ ...copy, id: uid(), x: src.x + 20, y: src.y - 20 });
}

export function deleteSprite(id: string): void {
  const project = vm.snapshot();
  const i = project.targets.findIndex((t) => t.id === id);
  if (i < 1) return;
  const targets = project.targets.filter((t) => t.id !== id);
  if (get().targetId === id) set({ targetId: (targets[i] ?? targets[i - 1]!).id, brokenCode: false });
  commit({ ...project, targets, monitors: project.monitors.filter((m) => m.targetId !== id) });
}

/** Renames a sprite and every dropdown that points at it. */
export function renameSprite(id: string, name: string): void {
  const project = vm.snapshot();
  const old = project.targets.find((t) => t.id === id);
  const clean = name.trim();
  const banned = ['Stage', 'myself', 'edge', 'mouse-pointer', 'random position'];
  if (!old || old.isStage || !clean || clean === old.name) return;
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

export function reorderSprites(from: string, to: string): void {
  const project = vm.snapshot();
  const [stage, ...rest] = project.targets;
  const a = rest.findIndex((t) => t.id === from);
  const b = rest.findIndex((t) => t.id === to);
  if (a < 0 || b < 0 || a === b) return;
  rest.splice(b, 0, ...rest.splice(a, 1));
  commit({ ...project, targets: [stage!, ...rest] });
}

// ---- costumes and sounds ----

export function addCostume(targetId: string, costume: Costume): void {
  updateTarget(targetId, (t) => ({
    costumes: [...t.costumes, { ...costume, name: uniqueName(costume.name, t.costumes.map((c) => c.name)) }],
    costume: t.costumes.length,
  }));
}
export const updateCostume = (targetId: string, id: string, patch: Partial<Costume>): void =>
  updateTarget(targetId, (t) => ({ costumes: t.costumes.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
export const addSound = (targetId: string, sound: Sound): void =>
  updateTarget(targetId, (t) => ({ sounds: [...t.sounds, { ...sound, name: uniqueName(sound.name, t.sounds.map((s) => s.name)) }] }));
export const updateSound = (targetId: string, id: string, patch: Partial<Sound>): void =>
  updateTarget(targetId, (t) => ({ sounds: t.sounds.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));

/** Moves one entry of a list to another place, for drag and drop. */
export const moveItem = <T,>(list: readonly T[], from: number, to: number): T[] => {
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
  if (!clean) return 'Give it a name.';
  const visible = forAll ? project.targets : [target, project.targets[0]!];
  if (visible.some((t) => t[kind].some((v) => v.name === clean))) return `"${clean}" already exists.`;
  const owner = forAll ? project.targets[0]! : target;
  const id = uid();
  updateTarget(owner.id, (t) =>
    kind === 'variables' ? { variables: [...t.variables, { id, name: clean, value: 0 }] } : { lists: [...t.lists, { id, name: clean, value: [] }] },
  );
  setMonitor(kind === 'variables' ? 'data_variable' : 'data_list', id, owner.id, true);
  return null;
}

export function renameData(kind: 'variables' | 'lists', id: string, name: string): string | null {
  const { project } = get();
  const clean = name.trim();
  const owner = project.targets.find((t) => t[kind].some((v) => v.id === id));
  if (!owner || !clean) return 'Give it a name.';
  if (project.targets.some((t) => (t === owner || t.isStage || owner.isStage) && t[kind].some((v) => v.id !== id && v.name === clean))) return `"${clean}" already exists.`;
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
    blocks.filter((b) => !uses(b)).map((b) => ({
      ...b,
      ...(b.inputs ? { inputs: Object.fromEntries(Object.entries(b.inputs).map(([k, v]) => [k, v && typeof v === 'object' ? (prune([v])[0] ?? '') : v])) } : {}),
      ...(b.stacks ? { stacks: Object.fromEntries(Object.entries(b.stacks).map(([k, s]) => [k, prune(s)])) } : {}),
    }));
  const project = vm.snapshot();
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
        ...(hit ? { scripts: t.scripts.map((s) => ({ ...s, blocks: prune(s.blocks) })).filter((s) => s.blocks.length) } : {}),
      };
    }),
  });
}

// ---- monitors ----

const isData = (op: string): boolean => op === 'data_variable' || op === 'data_list';

export function findMonitor(project: Project, op: string, param: string, targetId: string): Monitor | undefined {
  return project.monitors.find((m) => m.op === op && m.param === param && (isData(op) || SPEC_BY_OP.get(op)?.only !== 'sprite' || m.targetId === targetId));
}
export function setMonitor(op: string, param: string, targetId: string, visible: boolean): void {
  const { project } = get();
  const found = findMonitor(project, op, param, targetId);
  if (!!found === visible) return;
  if (found) return update({ monitors: project.monitors.filter((m) => m !== found) });
  const owner = isData(op) ? (project.targets.find((t) => [...t.variables, ...t.lists].some((v) => v.id === param))?.id ?? targetId) : targetId;
  // First free spot down the left side.
  let y = 5;
  while (project.monitors.some((m) => m.x < 80 && Math.abs(m.y - y) < 24)) y += 27;
  update({ monitors: [...project.monitors, { id: uid(), op, param, targetId: owner, mode: 'normal', min: 0, max: 100, x: 5, y: y > 330 ? 5 : y }] });
}
export const updateMonitor = (id: string, patch: Partial<Monitor>): void =>
  update({ monitors: get().project.monitors.map((m) => (m.id === id ? { ...m, ...patch } : m)) });

export function setVariable(id: string, value: number): void {
  const owner = get().project.targets.find((t) => t.variables.some((v) => v.id === id));
  if (owner) updateTarget(owner.id, (t) => ({ variables: t.variables.map((v) => (v.id === id ? { ...v, value } : v)) }));
}
