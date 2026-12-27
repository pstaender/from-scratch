import type { CategoryId } from './palette';

/**
 * The block vocabulary. Blockly shapes, the palette, both code languages and the
 * runtime all read this table, so a new block needs one entry here plus an
 * implementation in `vm/primitives.ts`.
 */

export type MenuId =
  | 'goto'
  | 'glideto'
  | 'towards'
  | 'rotationStyle'
  | 'costume'
  | 'backdrop'
  | 'backdropSwitch'
  | 'looksEffect'
  | 'frontBack'
  | 'forwardBackward'
  | 'numberName'
  | 'sound'
  | 'soundEffect'
  | 'voice'
  | 'speechLanguage'
  | 'key'
  | 'greaterThan'
  | 'broadcast'
  | 'stop'
  | 'clone'
  | 'touching'
  | 'distance'
  | 'dragMode'
  | 'ofObject'
  | 'ofProperty'
  | 'current'
  | 'mathop'
  | 'penParam'
  | 'font'
  | 'textStyle'
  | 'textAlign'
  | 'textEffect';

export type Arg =
  | { kind: 'num' | 'str' | 'color'; def: string }
  | { kind: 'bool' }
  /** Dropdown that also accepts a reporter. */
  | { kind: 'menu'; menu: MenuId; def: string }
  /** Fixed dropdown. */
  | { kind: 'field'; menu: MenuId; def: string }
  | { kind: 'var' }
  | { kind: 'list' }
  | { kind: 'stack' };

export type Shape = 'hat' | 'stack' | 'cap' | 'reporter' | 'boolean';

export interface BlockSpec {
  op: string;
  cat: CategoryId;
  shape: Shape;
  /** `{NAME}` places an argument, `{#flag}` an icon, `\n` starts a new row. */
  text: string;
  args: Record<string, Arg>;
  /** Function name in JavaScript; Python uses the snake_case form. Empty: has its own syntax (see `code/`). */
  code: string;
  only?: 'sprite' | 'stage';
  /** Can be shown on the stage with a tick box. */
  monitor?: boolean;
  /** Not offered in the palette directly. */
  hidden?: boolean;
}

const n = (def: number | string): Arg => ({ kind: 'num', def: String(def) });
const s = (def: string): Arg => ({ kind: 'str', def });
const c = (def: string): Arg => ({ kind: 'color', def });
const m = (menu: MenuId, def: string): Arg => ({ kind: 'menu', menu, def });
const f = (menu: MenuId, def: string): Arg => ({ kind: 'field', menu, def });
const bool: Arg = { kind: 'bool' };
const stack: Arg = { kind: 'stack' };
const v: Arg = { kind: 'var' };
const l: Arg = { kind: 'list' };

type Extra = Partial<Pick<BlockSpec, 'only' | 'monitor' | 'hidden'>>;
const list: BlockSpec[] = [];
let cat: CategoryId = 'motion';
const def = (shape: Shape, op: string, code: string, text: string, args: Record<string, Arg> = {}, extra: Extra = {}) =>
  void list.push({ op, cat, shape, text, args, code, ...extra });

const sprite: Extra = { only: 'sprite' };
const stage: Extra = { only: 'stage' };

cat = 'motion';
def('stack', 'motion_move', 'move', 'move {STEPS} steps', { STEPS: n(10) }, sprite);
def('stack', 'motion_turnright', 'turnRight', 'turn {#cw} {DEGREES} degrees', { DEGREES: n(15) }, sprite);
def('stack', 'motion_turnleft', 'turnLeft', 'turn {#ccw} {DEGREES} degrees', { DEGREES: n(15) }, sprite);
def('stack', 'motion_goto', 'goTo', 'go to {TO}', { TO: m('goto', 'random position') }, sprite);
def('stack', 'motion_gotoxy', 'goToXY', 'go to x: {X} y: {Y}', { X: n(0), Y: n(0) }, sprite);
def(
  'stack',
  'motion_glideto',
  'glideTo',
  'glide {SECS} secs to {TO}',
  { SECS: n(1), TO: m('glideto', 'random position') },
  sprite,
);
def(
  'stack',
  'motion_glidexy',
  'glideToXY',
  'glide {SECS} secs to x: {X} y: {Y}',
  { SECS: n(1), X: n(0), Y: n(0) },
  sprite,
);
def('stack', 'motion_point', 'pointInDirection', 'point in direction {DIRECTION}', { DIRECTION: n(90) }, sprite);
def(
  'stack',
  'motion_towards',
  'pointTowards',
  'point towards {TOWARDS}',
  { TOWARDS: m('towards', 'mouse-pointer') },
  sprite,
);
def('stack', 'motion_changex', 'changeX', 'change x by {DX}', { DX: n(10) }, sprite);
def('stack', 'motion_setx', 'setX', 'set x to {X}', { X: n(0) }, sprite);
def('stack', 'motion_changey', 'changeY', 'change y by {DY}', { DY: n(10) }, sprite);
def('stack', 'motion_sety', 'setY', 'set y to {Y}', { Y: n(0) }, sprite);
def('stack', 'motion_bounce', 'ifOnEdgeBounce', 'if on edge, bounce', {}, sprite);
def(
  'stack',
  'motion_rotationstyle',
  'setRotationStyle',
  'set rotation style {STYLE}',
  { STYLE: f('rotationStyle', 'left-right') },
  sprite,
);
def('reporter', 'motion_x', 'xPosition', 'x position', {}, { ...sprite, monitor: true });
def('reporter', 'motion_y', 'yPosition', 'y position', {}, { ...sprite, monitor: true });
def('reporter', 'motion_direction', 'direction', 'direction', {}, { ...sprite, monitor: true });

cat = 'looks';
def(
  'stack',
  'looks_sayfor',
  'sayFor',
  'say {MESSAGE} for {SECS} seconds',
  { MESSAGE: s('Hello!'), SECS: n(2) },
  sprite,
);
def('stack', 'looks_say', 'say', 'say {MESSAGE}', { MESSAGE: s('Hello!') }, sprite);
def(
  'stack',
  'looks_thinkfor',
  'thinkFor',
  'think {MESSAGE} for {SECS} seconds',
  { MESSAGE: s('Hmm...'), SECS: n(2) },
  sprite,
);
def('stack', 'looks_think', 'think', 'think {MESSAGE}', { MESSAGE: s('Hmm...') }, sprite);
def(
  'stack',
  'looks_switchcostume',
  'switchCostume',
  'switch costume to {COSTUME}',
  { COSTUME: m('costume', '') },
  sprite,
);
def('stack', 'looks_nextcostume', 'nextCostume', 'next costume', {}, sprite);
def('stack', 'looks_switchbackdrop', 'switchBackdrop', 'switch backdrop to {BACKDROP}', {
  BACKDROP: m('backdropSwitch', ''),
});
def(
  'stack',
  'looks_switchbackdropwait',
  'switchBackdropAndWait',
  'switch backdrop to {BACKDROP} and wait',
  { BACKDROP: m('backdropSwitch', '') },
  stage,
);
def('stack', 'looks_nextbackdrop', 'nextBackdrop', 'next backdrop');
def('stack', 'looks_changesize', 'changeSize', 'change size by {CHANGE}', { CHANGE: n(10) }, sprite);
def('stack', 'looks_setsize', 'setSize', 'set size to {SIZE} %', { SIZE: n(100) }, sprite);
def('stack', 'looks_changeeffect', 'changeEffect', 'change {EFFECT} effect by {CHANGE}', {
  EFFECT: f('looksEffect', 'color'),
  CHANGE: n(25),
});
def('stack', 'looks_seteffect', 'setEffect', 'set {EFFECT} effect to {VALUE}', {
  EFFECT: f('looksEffect', 'color'),
  VALUE: n(0),
});
def('stack', 'looks_cleareffects', 'clearGraphicEffects', 'clear graphic effects');
def('stack', 'looks_show', 'show', 'show', {}, sprite);
def('stack', 'looks_hide', 'hide', 'hide', {}, sprite);
def('stack', 'looks_gotofrontback', 'goToLayer', 'go to {LAYER} layer', { LAYER: f('frontBack', 'front') }, sprite);
def(
  'stack',
  'looks_golayers',
  'changeLayer',
  'go {DIRECTION} {NUM} layers',
  { DIRECTION: f('forwardBackward', 'forward'), NUM: n(1) },
  sprite,
);
def(
  'reporter',
  'looks_costume',
  'costume',
  'costume {PROPERTY}',
  { PROPERTY: f('numberName', 'number') },
  { ...sprite, monitor: true },
);
def(
  'reporter',
  'looks_backdrop',
  'backdrop',
  'backdrop {PROPERTY}',
  { PROPERTY: f('numberName', 'number') },
  { monitor: true },
);
def('reporter', 'looks_size', 'size', 'size', {}, { ...sprite, monitor: true });

cat = 'sound';
def('stack', 'sound_playuntildone', 'playSoundUntilDone', 'play sound {SOUND} until done', { SOUND: m('sound', '') });
def('stack', 'sound_play', 'startSound', 'start sound {SOUND}', { SOUND: m('sound', '') });
def('stack', 'sound_stopall', 'stopAllSounds', 'stop all sounds');
def('stack', 'sound_speak', 'speak', 'say {TEXT} in a {VOICE} {LANGUAGE} voice', {
  TEXT: s('Hello!'),
  VOICE: f('voice', 'female'),
  LANGUAGE: f('speechLanguage', 'English'),
});
def('stack', 'sound_changeeffect', 'changeSoundEffect', 'change {EFFECT} effect by {VALUE}', {
  EFFECT: f('soundEffect', 'pitch'),
  VALUE: n(10),
});
def('stack', 'sound_seteffect', 'setSoundEffect', 'set {EFFECT} effect to {VALUE}', {
  EFFECT: f('soundEffect', 'pitch'),
  VALUE: n(100),
});
def('stack', 'sound_cleareffects', 'clearSoundEffects', 'clear sound effects');
def('stack', 'sound_changevolume', 'changeVolume', 'change volume by {VOLUME}', { VOLUME: n(-10) });
def('stack', 'sound_setvolume', 'setVolume', 'set volume to {VOLUME} %', { VOLUME: n(100) });
def('reporter', 'sound_volume', 'volume', 'volume', {}, { monitor: true });

cat = 'events';
def('hat', 'event_flag', 'whenFlagClicked', 'when {#flag} clicked');
def('hat', 'event_key', 'whenKeyPressed', 'when {KEY} key pressed', { KEY: f('key', 'space') });
def('hat', 'event_spriteclicked', 'whenThisSpriteClicked', 'when this sprite clicked', {}, sprite);
def('hat', 'event_stageclicked', 'whenStageClicked', 'when stage clicked', {}, stage);
def('hat', 'event_backdrop', 'whenBackdropSwitchesTo', 'when backdrop switches to {BACKDROP}', {
  BACKDROP: f('backdrop', ''),
});
def('hat', 'event_greaterthan', 'whenGreaterThan', 'when {WHAT} > {VALUE}', {
  WHAT: f('greaterThan', 'loudness'),
  VALUE: n(10),
});
def('hat', 'event_receive', 'whenIReceive', 'when I receive {MESSAGE}', { MESSAGE: f('broadcast', 'message1') });
def('stack', 'event_broadcast', 'broadcast', 'broadcast {MESSAGE}', { MESSAGE: m('broadcast', 'message1') });
def('stack', 'event_broadcastwait', 'broadcastAndWait', 'broadcast {MESSAGE} and wait', {
  MESSAGE: m('broadcast', 'message1'),
});

cat = 'control';
def('stack', 'control_wait', 'wait', 'wait {DURATION} seconds', { DURATION: n(1) });
def('stack', 'control_repeat', '', 'repeat {TIMES}\n{SUBSTACK}\n{#loop}', { TIMES: n(10), SUBSTACK: stack });
def('cap', 'control_forever', '', 'forever\n{SUBSTACK}\n{#loop}', { SUBSTACK: stack });
def('stack', 'control_if', '', 'if {CONDITION} then\n{SUBSTACK}', { CONDITION: bool, SUBSTACK: stack });
def('stack', 'control_ifelse', '', 'if {CONDITION} then\n{SUBSTACK}\nelse\n{SUBSTACK2}', {
  CONDITION: bool,
  SUBSTACK: stack,
  SUBSTACK2: stack,
});
def('stack', 'control_waituntil', 'waitUntil', 'wait until {CONDITION}', { CONDITION: bool });
def('stack', 'control_repeatuntil', '', 'repeat until {CONDITION}\n{SUBSTACK}\n{#loop}', {
  CONDITION: bool,
  SUBSTACK: stack,
});
def('stack', 'control_stop', 'stop', 'stop {WHAT}', { WHAT: f('stop', 'all') });
def('hat', 'control_startasclone', 'whenIStartAsClone', 'when I start as a clone', {}, sprite);
def('stack', 'control_createclone', 'createCloneOf', 'create clone of {CLONE}', { CLONE: m('clone', 'myself') });
def('cap', 'control_deleteclone', 'deleteThisClone', 'delete this clone', {}, sprite);

cat = 'sensing';
def(
  'boolean',
  'sensing_touching',
  'touching',
  'touching {OBJECT} ?',
  { OBJECT: m('touching', 'mouse-pointer') },
  sprite,
);
def('boolean', 'sensing_touchingcolor', 'touchingColor', 'touching color {COLOR} ?', { COLOR: c('#2e7bd6') }, sprite);
def(
  'boolean',
  'sensing_coloristouching',
  'colorIsTouchingColor',
  'color {COLOR} is touching {COLOR2} ?',
  { COLOR: c('#e4572e'), COLOR2: c('#f2c14e') },
  sprite,
);
def(
  'reporter',
  'sensing_distance',
  'distanceTo',
  'distance to {OBJECT}',
  { OBJECT: m('distance', 'mouse-pointer') },
  sprite,
);
def('stack', 'sensing_ask', 'askAndWait', 'ask {QUESTION} and wait', { QUESTION: s("What's your name?") });
def('reporter', 'sensing_answer', 'answer', 'answer', {}, { monitor: true });
def('boolean', 'sensing_keypressed', 'keyPressed', 'key {KEY} pressed?', { KEY: m('key', 'space') });
def('boolean', 'sensing_mousedown', 'mouseDown', 'mouse down?');
def('reporter', 'sensing_mousex', 'mouseX', 'mouse x');
def('reporter', 'sensing_mousey', 'mouseY', 'mouse y');
def('stack', 'sensing_dragmode', 'setDragMode', 'set drag mode {MODE}', { MODE: f('dragMode', 'draggable') }, sprite);
def('reporter', 'sensing_loudness', 'loudness', 'loudness', {}, { monitor: true });
def('reporter', 'sensing_timer', 'timer', 'timer', {}, { monitor: true });
def('stack', 'sensing_resettimer', 'resetTimer', 'reset timer');
def('reporter', 'sensing_of', 'propertyOf', '{PROPERTY} of {OBJECT}', {
  PROPERTY: f('ofProperty', 'backdrop #'),
  OBJECT: m('ofObject', 'Stage'),
});
def('reporter', 'sensing_current', 'current', 'current {WHAT}', { WHAT: f('current', 'year') }, { monitor: true });
def('reporter', 'sensing_dayssince', 'daysSince2000', 'days since 2000');
def('reporter', 'sensing_username', 'username', 'username', {}, { monitor: true });

cat = 'operators';
def('reporter', 'operator_add', '', '{A} + {B}', { A: n(''), B: n('') });
def('reporter', 'operator_subtract', '', '{A} - {B}', { A: n(''), B: n('') });
def('reporter', 'operator_multiply', '', '{A} * {B}', { A: n(''), B: n('') });
def('reporter', 'operator_divide', '', '{A} / {B}', { A: n(''), B: n('') });
def('reporter', 'operator_random', 'pickRandom', 'pick random {FROM} to {TO}', { FROM: n(1), TO: n(10) });
def('boolean', 'operator_gt', '', '{A} > {B}', { A: s(''), B: s('50') });
def('boolean', 'operator_lt', '', '{A} < {B}', { A: s(''), B: s('50') });
def('boolean', 'operator_equals', '', '{A} = {B}', { A: s(''), B: s('50') });
def('boolean', 'operator_and', '', '{A} and {B}', { A: bool, B: bool });
def('boolean', 'operator_or', '', '{A} or {B}', { A: bool, B: bool });
def('boolean', 'operator_not', '', 'not {A}', { A: bool });
def('reporter', 'operator_join', 'join', 'join {A} {B}', { A: s('apple '), B: s('banana') });
def('reporter', 'operator_letterof', 'letterOf', 'letter {LETTER} of {STRING}', { LETTER: n(1), STRING: s('apple') });
def('reporter', 'operator_length', 'lengthOf', 'length of {STRING}', { STRING: s('apple') });
def('boolean', 'operator_contains', 'contains', '{STRING} contains {PART} ?', { STRING: s('apple'), PART: s('a') });
def('reporter', 'operator_mod', '', '{A} mod {B}', { A: n(''), B: n('') });
def('reporter', 'operator_round', 'round', 'round {NUM}', { NUM: n('') });
def('reporter', 'operator_mathop', '', '{OPERATOR} of {NUM}', { OPERATOR: f('mathop', 'abs'), NUM: n('') });

cat = 'variables';
def('reporter', 'data_variable', '', '{VARIABLE}', { VARIABLE: v }, { hidden: true });
def('stack', 'data_set', '', 'set {VARIABLE} to {VALUE}', { VARIABLE: v, VALUE: s('0') });
def('stack', 'data_change', '', 'change {VARIABLE} by {VALUE}', { VARIABLE: v, VALUE: n(1) });
def('stack', 'data_show', 'showVariable', 'show variable {VARIABLE}', { VARIABLE: v });
def('stack', 'data_hide', 'hideVariable', 'hide variable {VARIABLE}', { VARIABLE: v });

cat = 'lists';
def('reporter', 'data_list', '', '{LIST}', { LIST: l }, { hidden: true });
def('stack', 'data_add', '', 'add {ITEM} to {LIST}', { ITEM: s('thing'), LIST: l });
def('stack', 'data_delete', '', 'delete {INDEX} of {LIST}', { INDEX: n(1), LIST: l });
def('stack', 'data_deleteall', '', 'delete all of {LIST}', { LIST: l });
def('stack', 'data_insert', '', 'insert {ITEM} at {INDEX} of {LIST}', { ITEM: s('thing'), INDEX: n(1), LIST: l });
def('stack', 'data_replace', '', 'replace item {INDEX} of {LIST} with {ITEM}', {
  INDEX: n(1),
  LIST: l,
  ITEM: s('thing'),
});
def('reporter', 'data_item', '', 'item {INDEX} of {LIST}', { INDEX: n(1), LIST: l });
def('reporter', 'data_indexof', '', 'item # of {ITEM} in {LIST}', { ITEM: s('thing'), LIST: l });
def('reporter', 'data_length', '', 'length of {LIST}', { LIST: l });
def('boolean', 'data_contains', '', '{LIST} contains {ITEM} ?', { LIST: l, ITEM: s('thing') });
def('stack', 'data_showlist', 'showList', 'show list {LIST}', { LIST: l });
def('stack', 'data_hidelist', 'hideList', 'hide list {LIST}', { LIST: l });

cat = 'pen';
def('stack', 'pen_clear', 'eraseAll', 'erase all');
def('stack', 'pen_stamp', 'stamp', 'stamp', {}, sprite);
def('stack', 'pen_down', 'penDown', 'pen down', {}, sprite);
def('stack', 'pen_up', 'penUp', 'pen up', {}, sprite);
def('stack', 'pen_setcolor', 'setPenColor', 'set pen color to {COLOR}', { COLOR: c('#2e7bd6') }, sprite);
def(
  'stack',
  'pen_changeparam',
  'changePen',
  'change pen {PARAM} by {VALUE}',
  { PARAM: m('penParam', 'color'), VALUE: n(10) },
  sprite,
);
def(
  'stack',
  'pen_setparam',
  'setPen',
  'set pen {PARAM} to {VALUE}',
  { PARAM: m('penParam', 'color'), VALUE: n(50) },
  sprite,
);
def('stack', 'pen_changesize', 'changePenSize', 'change pen size by {SIZE}', { SIZE: n(1) }, sprite);
def('stack', 'pen_setsize', 'setPenSize', 'set pen size to {SIZE}', { SIZE: n(1) }, sprite);

cat = 'text';
def(
  'stack',
  'text_show',
  'showText',
  'show text {TEXT} at x: {X} y: {Y}\nwith font {FONT} in {STYLE}\nwith size {SIZE} in color {COLOR}\naligned {ALIGN} with {EFFECT}',
  {
    TEXT: s('Hello!'),
    X: n(0),
    Y: n(0),
    FONT: f('font', 'Arial'),
    STYLE: f('textStyle', 'regular'),
    SIZE: n(40),
    COLOR: c('#029ae5'),
    ALIGN: f('textAlign', 'center'),
    EFFECT: f('textEffect', 'no effect'),
  },
);

export const SPECS: readonly BlockSpec[] = list;
export const SPEC_BY_OP: ReadonlyMap<string, BlockSpec> = new Map(list.map((b) => [b.op, b]));

/** Custom block opcodes. Their shape comes from a `ProcDef`, not from the table above. */
export const PROC_DEF = 'procedures_definition';
export const PROC_CALL = 'procedures_call';
export const PROC_ARG = 'argument_string';
export const PROC_ARG_BOOL = 'argument_boolean';

export const isReporterOp = (op: string): boolean => {
  if (op === PROC_ARG || op === PROC_ARG_BOOL) return true;
  const shape = SPEC_BY_OP.get(op)?.shape;
  return shape === 'reporter' || shape === 'boolean';
};
export const isBooleanOp = (op: string): boolean => op === PROC_ARG_BOOL || SPEC_BY_OP.get(op)?.shape === 'boolean';
export const isHatOp = (op: string): boolean => op === PROC_DEF || SPEC_BY_OP.get(op)?.shape === 'hat';

/** Blocks nothing can follow. "stop other scripts" is the one stop block that lets the script go on. */
export const isCapNode = (op: string, fields?: Record<string, string>): boolean =>
  SPEC_BY_OP.get(op)?.shape === 'cap' || (op === 'control_stop' && fields?.WHAT !== OTHER_SCRIPTS);

export const OTHER_SCRIPTS = 'other scripts in sprite';
