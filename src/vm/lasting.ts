import type { BlockNode, Scalar } from '../model/types';
import type { Actor } from './actor';
import { placesOf } from './places';
import { COMMANDS, SETTLE, argsOf } from './primitives';
import type { Thread, VM } from './vm';

/**
 * Edits show on the stage at once, also when the block has already run: what it did is taken back and it runs again
 * with its new values. That only happens to what nothing else has changed since.
 */

/** Something a block changes: a property of an actor, or an entry in one of its groups. */
interface Slot {
  owner: Actor;
  group: '' | 'effects' | 'soundEffects' | 'pen' | 'vars' | 'layer';
  name: string;
}

/** A custom block being run, with the values it was given. */
export interface Call {
  block: BlockNode;
  args: Record<string, Scalar>;
  outer: Call | null;
  /** Counts how often `args` changed. */
  version: number;
}

/** What a block did last. */
export interface Mark {
  thread: Thread;
  block: BlockNode;
  call: Call | null;
  version: number;
  slots: { slot: Slot; before: unknown; after: unknown }[];
  /** Order in which the blocks ran. */
  at: number;
  /** The block was deleted; undo may bring it back. */
  gone: boolean;
}

type Slots = (t: Thread, b: BlockNode) => Slot[];
const own =
  (...names: (keyof Actor)[]): Slots =>
  (t) =>
    names.map((name) => ({ owner: t.actor, group: '', name }));
const part =
  (group: Slot['group'], ...names: string[]): Slots =>
  (t) =>
    names.map((name) => ({ owner: t.actor, group, name }));
const chosen =
  (group: Slot['group']): Slots =>
  (t, b) => [{ owner: t.actor, group, name: b.fields?.EFFECT ?? '' }];
const place = own('x', 'y');
const ink = part('pen', 'color', 'saturation', 'brightness', 'transparency');
const backdrop: Slots = (t) => [{ owner: t.vm.stage, group: '', name: 'costume' }];
const soundEffect: Slots = (t, b) => part('soundEffects', b.fields?.EFFECT === 'pitch' ? 'pitch' : 'pan')(t, b);
const variable: Slots = (t, b) => {
  const name = b.fields?.VARIABLE ?? '';
  return [{ owner: t.actor.vars.has(name) ? t.actor : t.vm.stage, group: 'vars', name }];
};

/** Every block with inputs that leaves something behind belongs here. */
export const LASTING: Record<string, Slots> = {
  motion_move: place,
  motion_turnright: own('direction'),
  motion_turnleft: own('direction'),
  motion_goto: place,
  motion_gotoxy: place,
  motion_glideto: place,
  motion_glidexy: place,
  motion_point: own('direction'),
  motion_towards: own('direction'),
  motion_changex: own('x'),
  motion_setx: own('x'),
  motion_changey: own('y'),
  motion_sety: own('y'),
  motion_rotationstyle: own('rotationStyle'),
  looks_say: own('bubble'),
  looks_think: own('bubble'),
  looks_switchcostume: own('costume'),
  looks_switchbackdrop: backdrop,
  looks_switchbackdropwait: backdrop,
  looks_changesize: own('size'),
  looks_setsize: own('size'),
  looks_changeeffect: chosen('effects'),
  looks_seteffect: chosen('effects'),
  looks_gotofrontback: part('layer', ''),
  looks_golayers: part('layer', ''),
  sound_changeeffect: soundEffect,
  sound_seteffect: soundEffect,
  sound_changevolume: own('volume'),
  sound_setvolume: own('volume'),
  sensing_dragmode: own('draggable'),
  data_set: variable,
  data_change: variable,
  pen_setcolor: ink,
  pen_changeparam: ink,
  pen_setparam: ink,
  pen_changesize: part('pen', 'size'),
  pen_setsize: part('pen', 'size'),
  text_show: own('text'),
};
/** What exists only because of its block, and so goes with it. */
const WRITING = new Set(['looks_say', 'looks_think', 'text_show']);

const keyOf = (s: Slot): string => s.group + s.name;
type Bag = Record<string, unknown>;
const bag = (s: Slot): Bag =>
  (s.group === 'effects' || s.group === 'soundEffects' || s.group === 'pen'
    ? s.owner[s.group]
    : s.owner) as unknown as Bag;
function read(vm: VM, s: Slot): unknown {
  if (s.group === 'vars') return s.owner.vars.get(s.name);
  if (s.group === 'layer') return vm.actors.indexOf(s.owner);
  return bag(s)[s.name];
}
function write(vm: VM, s: Slot, value: unknown): void {
  if (s.group === 'vars') s.owner.vars.set(s.name, value as Scalar);
  else if (s.group === 'layer') vm.setLayer(s.owner, value as number);
  else bag(s)[s.name] = value;
}

const versionOf = (c: Call | null): number => (c ? c.version + versionOf(c.outer) : 0);
let clock = 0;

/** Call it before a block runs, and `end` when it is done. */
export function begin(t: Thread, b: BlockNode): Mark | null {
  const slots = LASTING[b.op];
  if (!slots || t.loose) return null;
  const block = t.latest(b);
  return {
    thread: t,
    block,
    call: t.call,
    version: versionOf(t.call),
    slots: slots(t, block).map((slot) => ({ slot, before: read(t.vm, slot), after: undefined })),
    at: 0,
    gone: false,
  };
}
export function end(m: Mark): void {
  m.at = ++clock;
  for (const s of m.slots) {
    s.after = read(m.thread.vm, s.slot);
    s.slot.owner.marks.set(keyOf(s.slot), m);
  }
}

/** What a block does depends on this; not on its comment or on what is inside its mouths. */
export const wording = (b: BlockNode): string =>
  JSON.stringify([b.op, b.fields, b.inputs], (key, v: unknown) => (key === 'id' || key === 'comment' ? undefined : v));
const sameWording = (a: BlockNode, b: BlockNode): boolean => a === b || wording(a) === wording(b);

const nodeNow = (t: Thread, b: BlockNode): BlockNode | undefined => placesOf(t.actor.def.scripts).get(b.id)?.node;

/** Runs something as if the thread were inside this call. */
function inside(t: Thread, call: Call | null, act: () => void): void {
  const { params, call: before } = t;
  t.params = call?.args ?? {};
  t.call = call;
  try {
    act();
  } finally {
    t.params = params;
    t.call = before;
  }
}
/** Hands changed inputs of a custom block on to the scripts that are using them. */
function refresh(t: Thread, call: Call | null): void {
  if (!call) return;
  refresh(t, call.outer);
  const now = nodeNow(t, call.block);
  if (!now) return;
  const names = t.actor.def.procs
    .find((p) => p.id === now.fields?.PROC)
    ?.parts.flatMap((p) => (p.kind === 'arg' ? [p.name] : []));
  const same = sameWording(now, call.block) && !!names?.every((n) => n in call.args);
  call.block = now;
  if (same) return;
  inside(t, call.outer, () => Object.assign(call.args, argsOf(t, now)));
  call.version++;
}

function again(m: Mark): boolean {
  const { thread: t } = m;
  const { vm } = t;
  const now = nodeNow(t, m.block);
  const version = versionOf(m.call);
  if (now ? !m.gone && version === m.version && sameWording(now, m.block) : m.gone || !WRITING.has(m.block.op)) {
    if (now) m.block = now;
    return false;
  }
  if (now && now.op !== m.block.op) return false;
  const mine = (s: Mark['slots'][number]) =>
    s.slot.owner.marks.get(keyOf(s.slot)) === m && Object.is(read(vm, s.slot), s.after);
  const back = m.slots.filter(mine);
  if (!back.length) return false;
  const others = m.slots
    .filter((s) => !back.includes(s))
    .map(({ slot }) => ({ slot, value: read(vm, slot), mark: slot.owner.marks.get(keyOf(slot)) }));
  for (const s of back) write(vm, s.slot, s.before);
  if (!now) {
    for (const s of back) s.after = s.before;
    m.gone = true;
    return true;
  }
  inside(t, m.call, () => {
    const mark = begin(t, now)!;
    (SETTLE[now.op] ?? COMMANDS[now.op]!)(t, now);
    end(mark);
  });
  for (const { slot, value, mark } of others) {
    write(vm, slot, value);
    if (mark) slot.owner.marks.set(keyOf(slot), mark);
  }
  return true;
}

/** Brings the stage in line with edited scripts of these sprites. True if that changed anything. */
export function applyEdits(vm: VM, edited: ReadonlySet<string>): boolean {
  const affects = (t: Thread) => !t.loose && !t.actor.dead && edited.has(t.actor.def.id);
  for (const t of vm.threads) if (affects(t)) refresh(t, t.call);
  const marks = new Set(vm.actors.flatMap((a) => [...a.marks.values()]).filter((m) => affects(m.thread)));
  let changed = false;
  for (const m of [...marks].sort((a, b) => a.at - b.at)) {
    refresh(m.thread, m.call);
    changed = again(m) || changed;
  }
  if (changed) vm.redraw();
  return changed;
}
