import { isHatOp } from '../blocks/spec';
import type { BlockNode, Scalar } from '../model/types';
import type { Actor } from './actor';
import { placesOf } from './places';
import { COMMANDS, SETTLE, argsOf } from './primitives';
import { wrapDirection } from './values';
import type { Thread, VM } from './vm';

/**
 * Edits show on the stage at once, also when the block has already run: what it did is taken back and, unless it was
 * deleted, it runs again with its new values. What other blocks did afterwards is put on top again. Anything changed
 * by hand since then is left alone.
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
  changes: Change[];
  /** Order in which the blocks ran. */
  at: number;
  /** The block was deleted or taken out of its script; undo may bring it back. */
  gone: boolean;
}
export interface Change {
  mark: Mark;
  slot: Slot;
  before: unknown;
  after: unknown;
}
/** What blocks did to one slot, each block once, in the order of their last run. */
export interface Chain {
  changes: Change[];
  /** The value before any of them ran for the first time, in whichever run: selecting a block starts its script too. */
  base: unknown;
  /** All blocks are gone and the slot is back at `base`; this is what it was without their last pass. */
  empty: { value: unknown } | null;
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

/** Every block that leaves something behind belongs here. */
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
  motion_bounce: own('x', 'y', 'direction'),
  motion_rotationstyle: own('rotationStyle'),
  looks_say: own('bubble'),
  looks_think: own('bubble'),
  looks_switchcostume: own('costume'),
  looks_nextcostume: own('costume'),
  looks_switchbackdrop: backdrop,
  looks_switchbackdropwait: backdrop,
  looks_nextbackdrop: backdrop,
  looks_changesize: own('size'),
  looks_setsize: own('size'),
  looks_changeeffect: chosen('effects'),
  looks_seteffect: chosen('effects'),
  looks_cleareffects: part('effects', 'color', 'fisheye', 'whirl', 'pixelate', 'mosaic', 'brightness', 'ghost'),
  looks_show: own('visible'),
  looks_hide: own('visible'),
  looks_gotofrontback: part('layer', ''),
  looks_golayers: part('layer', ''),
  sound_changeeffect: soundEffect,
  sound_seteffect: soundEffect,
  sound_cleareffects: part('soundEffects', 'pitch', 'pan'),
  sound_changevolume: own('volume'),
  sound_setvolume: own('volume'),
  sensing_dragmode: own('draggable'),
  data_set: variable,
  data_change: variable,
  pen_down: part('pen', 'down'),
  pen_up: part('pen', 'down'),
  pen_setcolor: ink,
  pen_changeparam: ink,
  pen_setparam: ink,
  pen_changesize: part('pen', 'size'),
  pen_setsize: part('pen', 'size'),
  text_show: own('text'),
};
/** Blocks that add to what is there, rather than setting it. */
const ADDING = new Set([
  ...['motion_move', 'motion_turnright', 'motion_turnleft', 'motion_changex', 'motion_changey'],
  ...['looks_changesize', 'looks_changeeffect', 'looks_golayers', 'sound_changeeffect', 'sound_changevolume'],
  ...['data_change', 'pen_changeparam', 'pen_changesize'],
]);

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
  const mark: Mark = { thread: t, block, call: t.call, version: versionOf(t.call), changes: [], at: 0, gone: false };
  mark.changes = slots(t, block).map((slot) => ({ mark, slot, before: read(t.vm, slot), after: undefined }));
  return mark;
}
export function end(m: Mark): void {
  m.at = ++clock;
  for (const c of m.changes) {
    c.after = read(m.thread.vm, c.slot);
    const chain = chainOf(c.slot);
    const { changes } = chain;
    // Something else came in between, so there is no way back any further.
    if (changes.length && !Object.is(changes.at(-1)!.after, c.before)) changes.length = 0;
    if (!changes.length) chain.base = c.before;
    // In a loop only the last pass counts. This also keeps the chain short.
    changes.splice(0, changes.findIndex((x) => x.mark.block.id === m.block.id) + 1);
    changes.push(c);
    chain.empty = null;
  }
}
function chainOf(s: Slot): Chain {
  const key = keyOf(s);
  let chain = s.owner.marks.get(key);
  if (!chain) s.owner.marks.set(key, (chain = { changes: [], base: undefined, empty: null }));
  return chain;
}

/** What a block does depends on this; not on its comment or on what is inside its mouths. */
export const wording = (b: BlockNode): string =>
  JSON.stringify([b.op, b.fields, b.inputs], (key, v: unknown) => (key === 'id' || key === 'comment' ? undefined : v));
const sameWording = (a: BlockNode, b: BlockNode): boolean => a === b || wording(a) === wording(b);

const nodeNow = (t: Thread, b: BlockNode): BlockNode | undefined => placesOf(t.actor.def.scripts).get(b.id)?.node;
/** The block as it is now, or nothing once it is deleted or taken out of the script that ran it. */
function stillThere(t: Thread, b: BlockNode): BlockNode | undefined {
  const places = placesOf(t.actor.def.scripts);
  const place = places.get(b.id);
  const start = t.blocks[0]!.id;
  // Put below another start block it is still in use, and so it is when only the first block of its script is gone.
  const out = place && place.head.id !== start && places.has(start) && !isHatOp(place.head.op);
  return out ? undefined : place?.node;
}
const callsThere = (t: Thread, c: Call | null): boolean => !c || (!!stillThere(t, c.block) && callsThere(t, c.outer));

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

/** The part of a chain from this change on, if nothing but these blocks has touched the slot since. */
function since(vm: VM, c: Change): Change[] | null {
  const { changes } = chainOf(c.slot);
  const from = changes.indexOf(c);
  if (from < 0) return null;
  const rest = changes.slice(from);
  const whole = rest.every((x, i) => Object.is(x.after, i + 1 < rest.length ? rest[i + 1]!.before : read(vm, c.slot)));
  return whole ? rest.slice(1) : null;
}
/** Puts what later blocks did on top of a new value. */
function follow(vm: VM, slot: Slot, later: readonly Change[], start: unknown): void {
  let value = start;
  for (const c of later) {
    const by = ADDING.has(c.mark.block.op) ? Number(c.after) - Number(c.before) : NaN;
    c.before = value;
    if (Number.isNaN(by)) value = c.after;
    else {
      const sum = (Number(value) || 0) + by;
      value = slot.name === 'direction' ? wrapDirection(sum) : sum;
    }
    c.after = value;
  }
  write(vm, slot, value);
}

/** Sets the slot and everything in its chain to one value, when no block is left that did something to it. */
function level(vm: VM, c: Change, value: unknown): void {
  for (const x of chainOf(c.slot).changes) x.before = x.after = value;
  write(vm, c.slot, value);
}

function again(m: Mark): boolean {
  const { thread: t } = m;
  const { vm } = t;
  const now = callsThere(t, m.call) ? stillThere(t, m.block) : undefined;
  if (now ? !m.gone && versionOf(m.call) === m.version && sameWording(now, m.block) : m.gone) {
    if (now) m.block = now;
    return false;
  }
  if (now && now.op !== m.block.op) return false;
  if (now)
    for (const c of m.changes) {
      const chain = chainOf(c.slot);
      if (chain.empty && since(vm, c)) level(vm, c, chain.empty.value);
      chain.empty = null;
    }
  const old = m.changes.map((c) => ({ c, later: since(vm, c), value: read(vm, c.slot) }));
  if (!old.some((o) => o.later)) return false;
  for (const { c, later } of old) if (later) write(vm, c.slot, c.before);
  if (!now) {
    for (const { c, later } of old)
      if (later) {
        const { changes, base } = chainOf(c.slot);
        // Without the block that sets a value, there is nothing left of the runs before.
        if (changes[0] === c && !ADDING.has(m.block.op)) c.before = base;
        c.after = c.before;
        follow(vm, c.slot, later, c.before);
      }
    m.gone = true;
    for (const { c, later } of old) {
      const chain = chainOf(c.slot);
      if (!later || !chain.changes.every((x) => x.mark.gone)) continue;
      chain.empty = { value: read(vm, c.slot) };
      level(vm, c, chain.base);
    }
    return true;
  }
  let fresh: Mark = m;
  inside(t, m.call, () => {
    fresh = begin(t, now)!;
    (SETTLE[now.op] ?? COMMANDS[now.op]!)(t, now);
  });
  const same = (a: Slot, b: Slot) => a.owner === b.owner && keyOf(a) === keyOf(b);
  const done = fresh.changes.map((c) => ({ ...c, mark: m, after: read(vm, c.slot) }));
  m.changes = done.map((c) => {
    const o = old.find((x) => same(x.c.slot, c.slot));
    if (!o) {
      const chain = chainOf(c.slot);
      if (!chain.changes.length) chain.base = c.before;
      chain.changes.push(c);
      return c;
    }
    if (!o.later) {
      write(vm, c.slot, o.value);
      return o.c;
    }
    const { changes } = chainOf(c.slot);
    changes[changes.indexOf(o.c)] = c;
    follow(vm, c.slot, o.later, c.after);
    return c;
  });
  // It now changes something else, such as another variable.
  for (const { c, later } of old)
    if (later && !done.some((d) => same(d.slot, c.slot))) {
      const { changes } = chainOf(c.slot);
      changes.splice(changes.indexOf(c), 1);
      follow(vm, c.slot, later, c.before);
    }
  m.block = now;
  m.version = fresh.version;
  m.gone = false;
  return true;
}

/** Brings the stage in line with edited scripts of these sprites. True if that changed anything. */
export function applyEdits(vm: VM, edited: ReadonlySet<string>): boolean {
  const affects = (t: Thread) => !t.loose && !t.actor.dead && edited.has(t.actor.def.id);
  for (const t of vm.threads) if (affects(t)) refresh(t, t.call);
  const marks = new Set(
    vm.actors
      .flatMap((a) => [...a.marks.values()].flatMap((x) => x.changes.map((c) => c.mark)))
      .filter((m) => affects(m.thread)),
  );
  let changed = false;
  for (const m of [...marks].sort((a, b) => a.at - b.at)) {
    refresh(m.thread, m.call);
    changed = again(m) || changed;
  }
  if (changed) {
    for (const a of vm.actors) vm.audio.update(a);
    vm.redraw();
  }
  return changed;
}
