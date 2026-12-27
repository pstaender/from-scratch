import { OTHER_SCRIPTS, PROC_ARG, PROC_ARG_BOOL, PROC_CALL, PROC_DEF } from '../blocks/spec';
import { STAGE_H, STAGE_W, type BlockNode, type RotationStyle, type Scalar } from '../model/types';
import type { Gender, Language } from '../speech/voices';
import type { EffectName, ShownText } from './actor';
import {
  clamp,
  compare,
  listIndex,
  mathop,
  parseColor,
  pickRandom,
  rgbToHsv,
  toBool,
  toNum,
  toStr,
  wrapDirection,
} from './values';
import { StopProcedure, StopThread, type Run, type Thread } from './vm';

/** What each block does. Commands that take time are generators; the rest just act. */
type Command = (t: Thread, b: BlockNode) => Run | void;
type Reporter = (t: Thread, b: BlockNode) => Scalar;

const RAD = Math.PI / 180;

function spot(t: Thread, name: string): { x: number; y: number } | null {
  if (name === 'mouse-pointer') return t.vm.mouse;
  if (name === 'random position')
    return { x: Math.round((Math.random() - 0.5) * STAGE_W), y: Math.round((Math.random() - 0.5) * STAGE_H) };
  return t.vm.byName(name) ?? null;
}

type Point = { x: number; y: number };
const glideGoal = (t: Thread, b: BlockNode): Point | null => {
  if (b.op === 'motion_glidexy') return { x: t.num(b, 'X'), y: t.num(b, 'Y') };
  const p = spot(t, t.str(b, 'TO'));
  // The mouse and other sprites go on moving, the goal does not.
  return p && { x: p.x, y: p.y };
};
function* glide(t: Thread, b: BlockNode): Run {
  const secs = t.live(b, () => t.num(b, 'SECS'));
  const goal = t.live(b, () => glideGoal(t, b));
  const { x, y } = t.actor;
  const start = t.vm.now();
  for (let f = 0; f < 1;) {
    const to = goal();
    if (!to) return;
    f = secs() > 0 ? Math.min(1, (t.vm.now() - start) / (secs() * 1000)) : 1;
    t.vm.moveTo(t.actor, x + (to.x - x) * f, y + (to.y - y) * f);
    if (f < 1) yield 'wait';
  }
}

/** Long decimals are of no use to anyone reading or listening. */
const spoken = (value: Scalar): string =>
  typeof value === 'number' && !Number.isInteger(value) ? String(Number(value.toFixed(2))) : toStr(value);
function speak(t: Thread, value: Scalar, think: boolean): void {
  const text = spoken(value);
  t.actor.bubble = text ? { text, think } : null;
  t.vm.redraw();
}
function* speakFor(t: Thread, b: BlockNode, think: boolean): Run {
  const message = t.live(b, () => t.value(b, 'MESSAGE'));
  const secs = t.live(b, () => t.num(b, 'SECS'));
  let said = message();
  speak(t, said, think);
  let mine = t.actor.bubble;
  try {
    yield* t.sleep(() => {
      if (message() !== said && t.actor.bubble === mine) {
        speak(t, (said = message()), think);
        mine = t.actor.bubble;
      }
      return secs() * 1000;
    });
  } finally {
    // Also when the block is removed meanwhile.
    if (t.actor.bubble === mine) speak(t, '', false);
  }
}

/** Costume or backdrop number (0-based) from a name or a 1-based number. */
function pickCostume(names: string[], v: Scalar): number | null {
  if (typeof v !== 'number') {
    const i = names.indexOf(toStr(v));
    if (i >= 0) return i;
    if (toStr(v).trim() === '') return null;
  }
  const n = Number(v);
  return Number.isNaN(n) ? null : n - 1;
}
function switchBackdrop(t: Thread, v: Scalar): Thread[] {
  const { stage } = t.vm;
  const names = stage.def.costumes.map((c) => c.name);
  let i = pickCostume(names, v);
  if (!names.includes(toStr(v))) {
    if (v === 'next backdrop') i = stage.costume + 1;
    if (v === 'previous backdrop') i = stage.costume - 1;
    if (v === 'random backdrop')
      i = (stage.costume + 1 + Math.floor(Math.random() * Math.max(1, names.length - 1))) % names.length;
  }
  return i === null ? [] : t.vm.setBackdrop(i);
}
function* join(threads: Thread[]): Run {
  while (threads.some((x) => !x.done)) yield 'wait';
}

function setSize(t: Thread, size: number): void {
  const c = t.actor.currentCostume;
  const w = c?.width || 1;
  const h = c?.height || 1;
  const min = Math.min(100, Math.max(500 / w, 500 / h));
  const max = Math.min((150 * STAGE_W) / w, (150 * STAGE_H) / h);
  t.actor.size = clamp(size, min, Math.max(100, max));
  t.vm.redraw();
}
function setEffect(t: Thread, name: string, value: number): void {
  const fx = name as EffectName;
  if (!(fx in t.actor.effects)) return;
  t.actor.effects[fx] = fx === 'ghost' ? clamp(value, 0, 100) : fx === 'brightness' ? clamp(value, -100, 100) : value;
  t.vm.redraw();
}
function setSoundEffect(t: Thread, name: string, value: number): void {
  if (name === 'pitch') t.actor.soundEffects.pitch = clamp(value, -360, 360);
  else t.actor.soundEffects.pan = clamp(value, -100, 100);
  t.vm.audio.update(t.actor);
}
function setVolume(t: Thread, value: number): void {
  t.actor.volume = clamp(value, 0, 100);
  t.vm.audio.update(t.actor);
}
function playSound(t: Thread, b: BlockNode): { done: boolean } | null {
  const sounds = t.actor.def.sounds;
  const v = t.value(b, 'SOUND');
  const n = toNum(v);
  const sound =
    sounds.find((s) => s.name === toStr(v)) ??
    (n ? sounds[(((n - 1) % sounds.length) + sounds.length) % sounds.length] : undefined);
  return sound ? t.vm.audio.play(t.actor, sound) : null;
}

function setPen(t: Thread, param: string, value: number, relative: boolean): void {
  const pen = t.actor.pen;
  if (param !== 'color' && param !== 'saturation' && param !== 'brightness' && param !== 'transparency') return;
  const v = relative ? pen[param] + value : value;
  pen[param] = param === 'color' ? ((v % 100) + 100) % 100 : clamp(v, 0, 100);
}
const setVar = (t: Thread, id: string, v: Scalar): void => void t.vm.varHome(t.actor, id).set(id, v);
const getVar = (t: Thread, id: string): Scalar => t.vm.varHome(t.actor, id).get(id) ?? 0;

const turn = (t: Thread, by: number): void => {
  t.actor.direction = wrapDirection(t.actor.direction + by);
  t.vm.redraw();
};

/** The inputs of a call of a custom block, by name. */
export function argsOf(t: Thread, b: BlockNode): Record<string, Scalar> | null {
  const proc = t.actor.def.procs.find((p) => p.id === t.field(b, 'PROC'));
  if (!proc) return null;
  const args: Record<string, Scalar> = {};
  for (const p of proc.parts)
    if (p.kind === 'arg') args[p.name] = p.type === 'boolean' ? t.bool(b, p.id) : t.value(b, p.id);
  return args;
}

const glideOver = (t: Thread, b: BlockNode): void => {
  const to = glideGoal(t, b);
  if (to) t.vm.moveTo(t.actor, to.x, to.y);
};
/** The outcome of commands that take time, for blocks edited after they are done (`lasting.ts`). */
export const SETTLE: Record<string, (t: Thread, b: BlockNode) => void> = {
  motion_glideto: glideOver,
  motion_glidexy: glideOver,
  looks_switchbackdropwait: (t, b) => void switchBackdrop(t, t.value(b, 'BACKDROP')),
};

export const COMMANDS: Record<string, Command> = {
  // Motion
  motion_move: (t, b) => {
    const n = t.num(b, 'STEPS');
    const a = t.actor;
    t.vm.moveTo(a, a.x + n * Math.sin(a.direction * RAD), a.y + n * Math.cos(a.direction * RAD));
  },
  motion_turnright: (t, b) => turn(t, t.num(b, 'DEGREES')),
  motion_turnleft: (t, b) => turn(t, -t.num(b, 'DEGREES')),
  motion_goto: (t, b) => {
    const p = spot(t, t.str(b, 'TO'));
    if (p) t.vm.moveTo(t.actor, p.x, p.y);
  },
  motion_gotoxy: (t, b) => t.vm.moveTo(t.actor, t.num(b, 'X'), t.num(b, 'Y')),
  motion_glideto: (t, b) => glide(t, b),
  motion_glidexy: (t, b) => glide(t, b),
  motion_point: (t, b) => {
    t.actor.direction = wrapDirection(t.num(b, 'DIRECTION'));
    t.vm.redraw();
  },
  motion_towards: (t, b) => {
    const name = t.str(b, 'TOWARDS');
    const p = spot(t, name);
    if (!p) return;
    t.actor.direction = wrapDirection(
      name === 'random position'
        ? Math.round(Math.random() * 360)
        : 90 - Math.atan2(p.y - t.actor.y, p.x - t.actor.x) / RAD,
    );
    t.vm.redraw();
  },
  motion_changex: (t, b) => t.vm.moveTo(t.actor, t.actor.x + t.num(b, 'DX'), t.actor.y),
  motion_setx: (t, b) => t.vm.moveTo(t.actor, t.num(b, 'X'), t.actor.y),
  motion_changey: (t, b) => t.vm.moveTo(t.actor, t.actor.x, t.actor.y + t.num(b, 'DY')),
  motion_sety: (t, b) => t.vm.moveTo(t.actor, t.actor.x, t.num(b, 'Y')),
  motion_bounce: (t) => {
    const a = t.actor;
    const box = t.vm.renderer.bounds(a);
    const gaps = [
      { d: STAGE_W / 2 + box.left, x: 1, y: 0 },
      { d: STAGE_W / 2 - box.right, x: -1, y: 0 },
      { d: STAGE_H / 2 - box.top, x: 0, y: -1 },
      { d: STAGE_H / 2 + box.bottom, x: 0, y: 1 },
    ];
    const hit = gaps.reduce((m, g) => (g.d < m.d ? g : m));
    if (hit.d > 0) return;
    let dx = Math.sin(a.direction * RAD);
    let dy = Math.cos(a.direction * RAD);
    // Point away from the edge, at least a little, so the sprite never sticks to it.
    if (hit.x) dx = hit.x * Math.max(0.2, Math.abs(dx));
    if (hit.y) dy = hit.y * Math.max(0.2, Math.abs(dy));
    a.direction = wrapDirection(90 - Math.atan2(dy, dx) / RAD);
    const b = t.vm.renderer.bounds(a);
    const fix = (lo: number, hi: number, edge: number) =>
      hi - lo > edge * 2 ? 0 : Math.max(0, -edge - lo) - Math.max(0, hi - edge);
    t.vm.moveTo(a, a.x + fix(b.left, b.right, STAGE_W / 2), a.y + fix(b.bottom, b.top, STAGE_H / 2));
  },
  motion_rotationstyle: (t, b) => {
    t.actor.rotationStyle = t.field(b, 'STYLE') as RotationStyle;
    t.vm.redraw();
  },

  // Looks
  looks_say: (t, b) => speak(t, t.value(b, 'MESSAGE'), false),
  looks_think: (t, b) => speak(t, t.value(b, 'MESSAGE'), true),
  looks_sayfor: (t, b) => speakFor(t, b, false),
  looks_thinkfor: (t, b) => speakFor(t, b, true),
  looks_switchcostume: (t, b) => {
    const i = pickCostume(
      t.actor.def.costumes.map((c) => c.name),
      t.value(b, 'COSTUME'),
    );
    if (i !== null) t.vm.setCostume(t.actor, i);
  },
  looks_nextcostume: (t) => t.vm.setCostume(t.actor, t.actor.costume + 1),
  looks_switchbackdrop: (t, b) => void switchBackdrop(t, t.value(b, 'BACKDROP')),
  looks_switchbackdropwait: (t, b) => join(switchBackdrop(t, t.value(b, 'BACKDROP'))),
  looks_nextbackdrop: (t) => void t.vm.setBackdrop(t.vm.stage.costume + 1),
  looks_changesize: (t, b) => setSize(t, t.actor.size + t.num(b, 'CHANGE')),
  looks_setsize: (t, b) => setSize(t, t.num(b, 'SIZE')),
  looks_changeeffect: (t, b) => {
    const name = t.field(b, 'EFFECT');
    setEffect(t, name, (t.actor.effects[name as EffectName] ?? 0) + t.num(b, 'CHANGE'));
  },
  looks_seteffect: (t, b) => setEffect(t, t.field(b, 'EFFECT'), t.num(b, 'VALUE')),
  looks_cleareffects: (t) => {
    for (const k of Object.keys(t.actor.effects)) t.actor.effects[k as EffectName] = 0;
    t.vm.redraw();
  },
  looks_show: (t) => {
    t.actor.visible = true;
    t.vm.redraw();
  },
  looks_hide: (t) => {
    t.actor.visible = false;
    t.vm.redraw();
  },
  looks_gotofrontback: (t, b) => t.vm.setLayer(t.actor, t.field(b, 'LAYER') === 'front' ? Infinity : 1),
  looks_golayers: (t, b) =>
    t.vm.setLayer(
      t.actor,
      t.vm.actors.indexOf(t.actor) + (t.field(b, 'DIRECTION') === 'forward' ? 1 : -1) * Math.round(t.num(b, 'NUM')),
    ),

  // Sound
  sound_play: (t, b) => void playSound(t, b),
  *sound_playuntildone(t, b): Run {
    const s = playSound(t, b);
    while (s && !s.done) yield 'wait';
  },
  *sound_speak(t, b): Run {
    const s = t.vm.audio.speak(
      t.actor,
      spoken(t.value(b, 'TEXT')),
      t.field(b, 'VOICE') as Gender,
      t.field(b, 'LANGUAGE') as Language,
    );
    while (!s.done) yield 'wait';
  },
  sound_stopall: (t) => t.vm.audio.stopAll(),
  sound_changeeffect: (t, b) => {
    const name = t.field(b, 'EFFECT');
    const now = name === 'pitch' ? t.actor.soundEffects.pitch : t.actor.soundEffects.pan;
    setSoundEffect(t, name, now + t.num(b, 'VALUE'));
  },
  sound_seteffect: (t, b) => setSoundEffect(t, t.field(b, 'EFFECT'), t.num(b, 'VALUE')),
  sound_cleareffects: (t) => {
    t.actor.soundEffects = { pitch: 0, pan: 0 };
    t.vm.audio.update(t.actor);
  },
  sound_changevolume: (t, b) => setVolume(t, t.actor.volume + t.num(b, 'VOLUME')),
  sound_setvolume: (t, b) => setVolume(t, t.num(b, 'VOLUME')),

  // Events
  event_broadcast: (t, b) => {
    const name = t.str(b, 'MESSAGE').toLowerCase();
    t.vm.fire('event_receive', (h) => h.fields?.MESSAGE?.toLowerCase() === name);
  },
  *event_broadcastwait(t, b) {
    const name = t.str(b, 'MESSAGE').toLowerCase();
    yield* join(t.vm.fire('event_receive', (h) => h.fields?.MESSAGE?.toLowerCase() === name));
  },

  // Control
  control_wait: (t, b) => t.sleep(t.live(b, () => t.num(b, 'DURATION') * 1000)),
  *control_repeat(t, b) {
    const times = t.live(b, () => Math.round(t.num(b, 'TIMES')));
    for (let n = 0; n < times(); n++) {
      yield* t.mouth(b, 'SUBSTACK');
      yield* t.loop();
    }
  },
  *control_forever(t, b) {
    for (;;) {
      yield* t.mouth(b, 'SUBSTACK');
      yield* t.loop();
    }
  },
  control_if: (t, b) => (t.bool(b, 'CONDITION') ? t.mouth(b, 'SUBSTACK') : undefined),
  control_ifelse: (t, b) => t.mouth(b, t.bool(b, 'CONDITION') ? 'SUBSTACK' : 'SUBSTACK2'),
  *control_waituntil(t, b): Run {
    while (!t.bool(b, 'CONDITION')) yield 'wait';
  },
  *control_repeatuntil(t, b) {
    while (!t.bool(b, 'CONDITION')) {
      yield* t.mouth(b, 'SUBSTACK');
      yield* t.loop();
    }
  },
  control_stop: (t, b) => {
    const what = t.field(b, 'WHAT');
    if (what === OTHER_SCRIPTS) {
      for (const x of t.vm.threads) if (x.actor === t.actor && x !== t) x.done = true;
      return;
    }
    if (what === 'all') {
      t.vm.stopAll();
      throw new StopThread();
    }
    throw t.inProcedure ? new StopProcedure() : new StopThread();
  },
  control_createclone: (t, b) => {
    const name = t.str(b, 'CLONE');
    const of = name === 'myself' ? t.actor : t.vm.byName(name);
    if (of) t.vm.createClone(of);
  },
  control_deleteclone: (t) => {
    if (!t.actor.isClone) return;
    t.vm.remove(t.actor);
    throw new StopThread();
  },

  // Sensing
  *sensing_ask(t, b): Run {
    while (t.vm.question) yield 'wait';
    const question = t.live(b, () => t.str(b, 'QUESTION'));
    let text = question();
    let done = false;
    const visible = t.actor.visible && !t.actor.def.isStage;
    if (visible) speak(t, text, false);
    t.vm.ask(visible ? '' : text, t.actor, () => (done = true));
    try {
      while (!done) {
        yield 'wait';
        if (question() === text || done) continue;
        text = question();
        if (visible) speak(t, text, false);
        else t.vm.reword(text);
      }
    } finally {
      if (!done) t.vm.cancelQuestion();
      if (visible) speak(t, '', false);
    }
  },
  sensing_dragmode: (t, b) => void (t.actor.draggable = t.field(b, 'MODE') === 'draggable'),
  sensing_resettimer: (t) => t.vm.resetTimer(),

  // Variables and lists
  data_set: (t, b) => setVar(t, t.field(b, 'VARIABLE'), t.value(b, 'VALUE')),
  data_change: (t, b) => {
    const id = t.field(b, 'VARIABLE');
    setVar(t, id, toNum(getVar(t, id)) + t.num(b, 'VALUE'));
  },
  data_show: (t, b) => t.vm.onMonitor('data_variable', t.field(b, 'VARIABLE'), t.actor, true),
  data_hide: (t, b) => t.vm.onMonitor('data_variable', t.field(b, 'VARIABLE'), t.actor, false),
  data_showlist: (t, b) => t.vm.onMonitor('data_list', t.field(b, 'LIST'), t.actor, true),
  data_hidelist: (t, b) => t.vm.onMonitor('data_list', t.field(b, 'LIST'), t.actor, false),
  data_add: (t, b) => {
    const l = t.vm.list(t.actor, t.field(b, 'LIST'));
    if (l.length < 200_000) l.push(t.value(b, 'ITEM'));
  },
  data_delete: (t, b) => {
    const l = t.vm.list(t.actor, t.field(b, 'LIST'));
    const v = t.value(b, 'INDEX');
    if (v === 'all') l.length = 0;
    const i = listIndex(v, l.length);
    if (i) l.splice(i - 1, 1);
  },
  data_deleteall: (t, b) => void (t.vm.list(t.actor, t.field(b, 'LIST')).length = 0),
  data_insert: (t, b) => {
    const l = t.vm.list(t.actor, t.field(b, 'LIST'));
    const v = t.value(b, 'INDEX');
    const i = v === 'last' ? l.length + 1 : listIndex(v, l.length + 1);
    if (i) l.splice(i - 1, 0, t.value(b, 'ITEM'));
  },
  data_replace: (t, b) => {
    const l = t.vm.list(t.actor, t.field(b, 'LIST'));
    const i = listIndex(t.value(b, 'INDEX'), l.length);
    if (i) l[i - 1] = t.value(b, 'ITEM');
  },

  // Pen
  pen_clear: (t) => t.vm.renderer.penClear(),
  pen_stamp: (t) => t.vm.renderer.stamp(t.actor),
  pen_down: (t) => {
    t.actor.pen.down = true;
    t.vm.renderer.penLine(t.actor, t.actor.x, t.actor.y, t.actor.x, t.actor.y);
  },
  pen_up: (t) => void (t.actor.pen.down = false),
  pen_setcolor: (t, b) => {
    const [h, s, v] = rgbToHsv(parseColor(t.value(b, 'COLOR')));
    Object.assign(t.actor.pen, { color: h * 100, saturation: s * 100, brightness: v * 100, transparency: 0 });
  },
  pen_changeparam: (t, b) => setPen(t, t.str(b, 'PARAM'), t.num(b, 'VALUE'), true),
  pen_setparam: (t, b) => setPen(t, t.str(b, 'PARAM'), t.num(b, 'VALUE'), false),
  pen_changesize: (t, b) => void (t.actor.pen.size = clamp(t.actor.pen.size + t.num(b, 'SIZE'), 1, 1200)),
  pen_setsize: (t, b) => void (t.actor.pen.size = clamp(t.num(b, 'SIZE'), 1, 1200)),

  // Text
  text_show: (t, b) => {
    const text = spoken(t.value(b, 'TEXT'));
    t.actor.text = text
      ? {
          text,
          x: t.num(b, 'X'),
          y: t.num(b, 'Y'),
          font: t.field(b, 'FONT'),
          style: t.field(b, 'STYLE'),
          size: clamp(t.num(b, 'SIZE'), 1, 1000),
          color: `rgb(${parseColor(t.value(b, 'COLOR')).join(' ')})`,
          align: t.field(b, 'ALIGN') as ShownText['align'],
          effect: t.field(b, 'EFFECT'),
        }
      : null;
    t.vm.redraw();
  },

  // My Blocks
  *[PROC_CALL](t, b) {
    const id = t.field(b, 'PROC');
    const args = argsOf(t, b);
    const proc = t.actor.def.procs.find((p) => p.id === id);
    const script = t.actor.def.scripts.find((s) => s.blocks[0]?.op === PROC_DEF && s.blocks[0].fields?.PROC === id);
    if (!proc || !script || !args) return;
    const { params: outer, call } = t;
    const warp = proc.warp || t.warp > 0;
    t.params = args;
    t.call = { block: t.latest(b), args, outer: call, version: 0 };
    t.inProcedure++;
    if (warp) t.warp++;
    try {
      // Give endless recursion a chance to be stopped.
      if (t.inProcedure > 100) yield* t.loop();
      yield* t.stack(script.blocks, 1);
    } catch (e) {
      if (!(e instanceof StopProcedure)) throw e;
    } finally {
      t.params = outer;
      t.call = call;
      t.inProcedure--;
      if (warp) t.warp--;
    }
  },
};

const num =
  (f: (a: number, b: number) => number): Reporter =>
  (t, b) =>
    f(t.num(b, 'A'), t.num(b, 'B'));
const cmp =
  (f: (c: number) => boolean): Reporter =>
  (t, b) =>
    f(compare(t.value(b, 'A'), t.value(b, 'B')));
const numberName = (index: number, name: string | undefined, prop: string): Scalar =>
  prop === 'number' ? index + 1 : (name ?? '');

export const REPORTERS: Record<string, Reporter> = {
  motion_x: (t) => t.actor.x,
  motion_y: (t) => t.actor.y,
  motion_direction: (t) => t.actor.direction,
  looks_costume: (t, b) => numberName(t.actor.costume, t.actor.currentCostume?.name, t.field(b, 'PROPERTY')),
  looks_backdrop: (t, b) => numberName(t.vm.stage.costume, t.vm.stage.currentCostume?.name, t.field(b, 'PROPERTY')),
  looks_size: (t) => Math.round(t.actor.size),
  sound_volume: (t) => t.actor.volume,

  sensing_touching: (t, b) => {
    const what = t.str(b, 'OBJECT');
    const r = t.vm.renderer;
    if (what === 'mouse-pointer') return t.actor.visible && r.touchingPoint(t.actor, t.vm.mouse.x, t.vm.mouse.y);
    if (what === 'edge') {
      const x = r.bounds(t.actor);
      return x.left < -STAGE_W / 2 || x.right > STAGE_W / 2 || x.top > STAGE_H / 2 || x.bottom < -STAGE_H / 2;
    }
    return r.touchingActors(t.actor, t.vm.instances(what));
  },
  sensing_touchingcolor: (t, b) => t.vm.renderer.touchingColor(t.actor, t.vm.actors, parseColor(t.value(b, 'COLOR'))),
  sensing_coloristouching: (t, b) =>
    t.vm.renderer.touchingColor(
      t.actor,
      t.vm.actors,
      parseColor(t.value(b, 'COLOR2')),
      parseColor(t.value(b, 'COLOR')),
    ),
  sensing_distance: (t, b) => {
    const p = spot(t, t.str(b, 'OBJECT'));
    return p ? Math.hypot(p.x - t.actor.x, p.y - t.actor.y) : 10000;
  },
  sensing_answer: (t) => t.vm.answer,
  sensing_keypressed: (t, b) => {
    const k = t.str(b, 'KEY').toLowerCase();
    return k === 'any' ? t.vm.keys.size > 0 : t.vm.keys.has(k);
  },
  sensing_mousedown: (t) => t.vm.mouse.down,
  sensing_mousex: (t) => Math.round(t.vm.mouse.x),
  sensing_mousey: (t) => Math.round(t.vm.mouse.y),
  sensing_loudness: (t) => t.vm.audio.loudness(),
  sensing_timer: (t) => t.vm.timer(),
  sensing_of: (t, b) => {
    const a = t.vm.byName(t.str(b, 'OBJECT'));
    if (!a) return 0;
    const prop = t.field(b, 'PROPERTY');
    switch (prop) {
      case 'x position':
        return a.x;
      case 'y position':
        return a.y;
      case 'direction':
        return a.direction;
      case 'costume #':
      case 'backdrop #':
        return a.costume + 1;
      case 'costume name':
      case 'backdrop name':
        return a.currentCostume?.name ?? '';
      case 'size':
        return Math.round(a.size);
      case 'volume':
        return a.volume;
      default: {
        const v = a.def.variables.find((x) => x.name === prop);
        return v ? (a.vars.get(v.id) ?? 0) : 0;
      }
    }
  },
  sensing_current: (t, b) => {
    const d = new Date();
    switch (t.field(b, 'WHAT')) {
      case 'year':
        return d.getFullYear();
      case 'month':
        return d.getMonth() + 1;
      case 'date':
        return d.getDate();
      case 'day of week':
        return d.getDay() + 1;
      case 'hour':
        return d.getHours();
      case 'minute':
        return d.getMinutes();
      default:
        return d.getSeconds();
    }
  },
  sensing_dayssince: () => (Date.now() - new Date(2000, 0, 1).getTime()) / 86_400_000,
  sensing_username: (t) => t.vm.username,

  operator_add: num((a, b) => a + b),
  operator_subtract: num((a, b) => a - b),
  operator_multiply: num((a, b) => a * b),
  operator_divide: num((a, b) => a / b),
  operator_mod: num((a, b) => {
    const r = a % b;
    return r / b < 0 ? r + b : r;
  }),
  operator_random: (t, b) => pickRandom(t.value(b, 'FROM'), t.value(b, 'TO')),
  operator_gt: cmp((c) => c > 0),
  operator_lt: cmp((c) => c < 0),
  operator_equals: cmp((c) => c === 0),
  operator_and: (t, b) => t.bool(b, 'A') && t.bool(b, 'B'),
  operator_or: (t, b) => t.bool(b, 'A') || t.bool(b, 'B'),
  operator_not: (t, b) => !t.bool(b, 'A'),
  operator_join: (t, b) => t.str(b, 'A') + t.str(b, 'B'),
  operator_letterof: (t, b) => t.str(b, 'STRING')[Math.floor(t.num(b, 'LETTER')) - 1] ?? '',
  operator_length: (t, b) => t.str(b, 'STRING').length,
  operator_contains: (t, b) => t.str(b, 'STRING').toLowerCase().includes(t.str(b, 'PART').toLowerCase()),
  operator_round: (t, b) => Math.round(t.num(b, 'NUM')),
  operator_mathop: (t, b) => mathop(t.field(b, 'OPERATOR'), t.num(b, 'NUM')),

  data_variable: (t, b) => getVar(t, t.field(b, 'VARIABLE')),
  data_list: (t, b) => {
    const l = t.vm.list(t.actor, t.field(b, 'LIST'));
    return l.join(l.length && l.every((x) => toStr(x).length === 1) ? '' : ' ');
  },
  data_item: (t, b) => {
    const l = t.vm.list(t.actor, t.field(b, 'LIST'));
    return l[listIndex(t.value(b, 'INDEX'), l.length) - 1] ?? '';
  },
  data_indexof: (t, b) => {
    const v = t.value(b, 'ITEM');
    return t.vm.list(t.actor, t.field(b, 'LIST')).findIndex((x) => compare(x, v) === 0) + 1;
  },
  data_length: (t, b) => t.vm.list(t.actor, t.field(b, 'LIST')).length,
  data_contains: (t, b) => {
    const v = t.value(b, 'ITEM');
    return t.vm.list(t.actor, t.field(b, 'LIST')).some((x) => compare(x, v) === 0);
  },

  [PROC_ARG]: (t, b) => t.params[t.field(b, 'NAME')] ?? 0,
  [PROC_ARG_BOOL]: (t, b) => toBool(t.params[t.field(b, 'NAME')] ?? false),
};
