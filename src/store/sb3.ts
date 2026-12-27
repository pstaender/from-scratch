import { unzipSync, strFromU8 } from 'fflate';
import { t as tr } from '../i18n';
import { closedMenu } from '../blocks/menus';
import { PROC_ARG, PROC_ARG_BOOL, PROC_CALL, PROC_DEF, SPEC_BY_OP } from '../blocks/spec';
import { newTarget } from '../model/factory';
import {
  isBlock,
  uid,
  uniqueName,
  type BlockNode,
  type Costume,
  type Monitor,
  type ProcDef,
  type Project,
  type RotationStyle,
  type Scalar,
  type Script,
  type Sound,
  type Target,
  type Value,
} from '../model/types';

/** Reads projects saved by the Scratch 3 editor (`.sb3`: a zip with project.json and the assets). */

type Primitive = [number, ...unknown[]];
interface SbBlock {
  opcode: string;
  next: string | null;
  parent: string | null;
  inputs: Record<string, [number, ...(string | Primitive | null)[]]>;
  fields: Record<string, [string, (string | null)?]>;
  topLevel?: boolean;
  shadow?: boolean;
  x?: number;
  y?: number;
  mutation?: Record<string, unknown>;
}
interface SbTarget {
  isStage: boolean;
  name: string;
  variables: Record<string, [string, Scalar, boolean?]>;
  lists: Record<string, [string, Scalar[]]>;
  blocks: Record<string, SbBlock | Primitive>;
  comments?: Record<
    string,
    { blockId: string | null; x: number | null; y: number | null; width: number; height: number; text: string }
  >;
  currentCostume: number;
  costumes: {
    name: string;
    assetId: string;
    md5ext?: string;
    dataFormat: string;
    bitmapResolution?: number;
    rotationCenterX?: number;
    rotationCenterY?: number;
  }[];
  sounds: { name: string; assetId: string; md5ext?: string; dataFormat: string; rate?: number; sampleCount?: number }[];
  volume: number;
  layerOrder?: number;
  visible?: boolean;
  x?: number;
  y?: number;
  size?: number;
  direction?: number;
  draggable?: boolean;
  rotationStyle?: string;
}
interface SbProject {
  targets: SbTarget[];
  monitors?: {
    id: string;
    mode: string;
    opcode: string;
    params: Record<string, string>;
    spriteName: string | null;
    x: number | null;
    y: number | null;
    visible: boolean;
    sliderMin?: number;
    sliderMax?: number;
  }[];
  extensions?: string[];
}

/** Their opcode → ours, with slot names in the same order as `theirs:ours`. */
export const MAP: Record<string, string> = {
  motion_movesteps: 'motion_move STEPS',
  motion_turnright: 'motion_turnright DEGREES',
  motion_turnleft: 'motion_turnleft DEGREES',
  motion_goto: 'motion_goto TO',
  motion_gotoxy: 'motion_gotoxy X Y',
  motion_glideto: 'motion_glideto SECS TO',
  motion_glidesecstoxy: 'motion_glidexy SECS X Y',
  motion_pointindirection: 'motion_point DIRECTION',
  motion_pointtowards: 'motion_towards TOWARDS',
  motion_changexby: 'motion_changex DX',
  motion_setx: 'motion_setx X',
  motion_changeyby: 'motion_changey DY',
  motion_sety: 'motion_sety Y',
  motion_ifonedgebounce: 'motion_bounce',
  motion_setrotationstyle: 'motion_rotationstyle STYLE',
  motion_xposition: 'motion_x',
  motion_yposition: 'motion_y',
  motion_direction: 'motion_direction',
  looks_sayforsecs: 'looks_sayfor MESSAGE SECS',
  looks_say: 'looks_say MESSAGE',
  looks_thinkforsecs: 'looks_thinkfor MESSAGE SECS',
  looks_think: 'looks_think MESSAGE',
  looks_switchcostumeto: 'looks_switchcostume COSTUME',
  looks_nextcostume: 'looks_nextcostume',
  looks_switchbackdropto: 'looks_switchbackdrop BACKDROP',
  looks_switchbackdroptoandwait: 'looks_switchbackdropwait BACKDROP',
  looks_nextbackdrop: 'looks_nextbackdrop',
  looks_changesizeby: 'looks_changesize CHANGE',
  looks_setsizeto: 'looks_setsize SIZE',
  looks_changeeffectby: 'looks_changeeffect EFFECT CHANGE',
  looks_seteffectto: 'looks_seteffect EFFECT VALUE',
  looks_cleargraphiceffects: 'looks_cleareffects',
  looks_show: 'looks_show',
  looks_hide: 'looks_hide',
  looks_gotofrontback: 'looks_gotofrontback FRONT_BACK:LAYER',
  looks_goforwardbackwardlayers: 'looks_golayers FORWARD_BACKWARD:DIRECTION NUM',
  looks_costumenumbername: 'looks_costume NUMBER_NAME:PROPERTY',
  looks_backdropnumbername: 'looks_backdrop NUMBER_NAME:PROPERTY',
  looks_size: 'looks_size',
  sound_playuntildone: 'sound_playuntildone SOUND_MENU:SOUND',
  sound_play: 'sound_play SOUND_MENU:SOUND',
  sound_stopallsounds: 'sound_stopall',
  text2speech_speakAndWaitBlock: 'sound_speak WORDS:TEXT',
  sound_changeeffectby: 'sound_changeeffect EFFECT VALUE',
  sound_seteffectto: 'sound_seteffect EFFECT VALUE',
  sound_cleareffects: 'sound_cleareffects',
  sound_changevolumeby: 'sound_changevolume VOLUME',
  sound_setvolumeto: 'sound_setvolume VOLUME',
  sound_volume: 'sound_volume',
  event_whenflagclicked: 'event_flag',
  event_whenkeypressed: 'event_key KEY_OPTION:KEY',
  event_whenthisspriteclicked: 'event_spriteclicked',
  event_whenstageclicked: 'event_stageclicked',
  event_whenbackdropswitchesto: 'event_backdrop BACKDROP',
  event_whengreaterthan: 'event_greaterthan WHENGREATERTHANMENU:WHAT VALUE',
  event_whenbroadcastreceived: 'event_receive BROADCAST_OPTION:MESSAGE',
  event_broadcast: 'event_broadcast BROADCAST_INPUT:MESSAGE',
  event_broadcastandwait: 'event_broadcastwait BROADCAST_INPUT:MESSAGE',
  control_wait: 'control_wait DURATION',
  control_repeat: 'control_repeat TIMES SUBSTACK',
  control_forever: 'control_forever SUBSTACK',
  control_if: 'control_if CONDITION SUBSTACK',
  control_if_else: 'control_ifelse CONDITION SUBSTACK SUBSTACK2',
  control_wait_until: 'control_waituntil CONDITION',
  control_repeat_until: 'control_repeatuntil CONDITION SUBSTACK',
  control_stop: 'control_stop STOP_OPTION:WHAT',
  control_start_as_clone: 'control_startasclone',
  control_create_clone_of: 'control_createclone CLONE_OPTION:CLONE',
  control_delete_this_clone: 'control_deleteclone',
  sensing_touchingobject: 'sensing_touching TOUCHINGOBJECTMENU:OBJECT',
  sensing_touchingcolor: 'sensing_touchingcolor COLOR',
  sensing_coloristouchingcolor: 'sensing_coloristouching COLOR COLOR2',
  sensing_distanceto: 'sensing_distance DISTANCETOMENU:OBJECT',
  sensing_askandwait: 'sensing_ask QUESTION',
  sensing_answer: 'sensing_answer',
  sensing_keypressed: 'sensing_keypressed KEY_OPTION:KEY',
  sensing_mousedown: 'sensing_mousedown',
  sensing_mousex: 'sensing_mousex',
  sensing_mousey: 'sensing_mousey',
  sensing_setdragmode: 'sensing_dragmode DRAG_MODE:MODE',
  sensing_loudness: 'sensing_loudness',
  sensing_timer: 'sensing_timer',
  sensing_resettimer: 'sensing_resettimer',
  sensing_of: 'sensing_of PROPERTY OBJECT',
  sensing_current: 'sensing_current CURRENTMENU:WHAT',
  sensing_dayssince2000: 'sensing_dayssince',
  sensing_username: 'sensing_username',
  operator_add: 'operator_add NUM1:A NUM2:B',
  operator_subtract: 'operator_subtract NUM1:A NUM2:B',
  operator_multiply: 'operator_multiply NUM1:A NUM2:B',
  operator_divide: 'operator_divide NUM1:A NUM2:B',
  operator_mod: 'operator_mod NUM1:A NUM2:B',
  operator_random: 'operator_random FROM TO',
  operator_gt: 'operator_gt OPERAND1:A OPERAND2:B',
  operator_lt: 'operator_lt OPERAND1:A OPERAND2:B',
  operator_equals: 'operator_equals OPERAND1:A OPERAND2:B',
  operator_and: 'operator_and OPERAND1:A OPERAND2:B',
  operator_or: 'operator_or OPERAND1:A OPERAND2:B',
  operator_not: 'operator_not OPERAND:A',
  operator_join: 'operator_join STRING1:A STRING2:B',
  operator_letter_of: 'operator_letterof LETTER STRING',
  operator_length: 'operator_length STRING',
  operator_contains: 'operator_contains STRING1:STRING STRING2:PART',
  operator_round: 'operator_round NUM',
  operator_mathop: 'operator_mathop OPERATOR NUM',
  data_setvariableto: 'data_set VARIABLE VALUE',
  data_changevariableby: 'data_change VARIABLE VALUE',
  data_showvariable: 'data_show VARIABLE',
  data_hidevariable: 'data_hide VARIABLE',
  data_addtolist: 'data_add ITEM LIST',
  data_deleteoflist: 'data_delete INDEX LIST',
  data_deletealloflist: 'data_deleteall LIST',
  data_insertatlist: 'data_insert ITEM INDEX LIST',
  data_replaceitemoflist: 'data_replace INDEX LIST ITEM',
  data_itemoflist: 'data_item INDEX LIST',
  data_itemnumoflist: 'data_indexof ITEM LIST',
  data_lengthoflist: 'data_length LIST',
  data_listcontainsitem: 'data_contains LIST ITEM',
  data_showlist: 'data_showlist LIST',
  data_hidelist: 'data_hidelist LIST',
  pen_clear: 'pen_clear',
  pen_stamp: 'pen_stamp',
  pen_penDown: 'pen_down',
  pen_penUp: 'pen_up',
  pen_setPenColorToColor: 'pen_setcolor COLOR',
  pen_changePenColorParamBy: 'pen_changeparam COLOR_PARAM:PARAM VALUE',
  pen_setPenColorParamTo: 'pen_setparam COLOR_PARAM:PARAM VALUE',
  pen_changePenSizeBy: 'pen_changesize SIZE',
  pen_setPenSizeTo: 'pen_setsize SIZE',
};

/** Internal menu values that differ from the visible text we store. */
export const WORDS: Record<string, string> = {
  _random_: 'random position',
  _mouse_: 'mouse-pointer',
  _edge_: 'edge',
  _myself_: 'myself',
  _stage_: 'Stage',
  PAN: 'pan left/right',
  DAYOFWEEK: 'day of week',
};
const word = (raw: unknown): string => WORDS[String(raw)] ?? String(raw ?? '');

const isPrimitive = (b: unknown): b is Primitive => Array.isArray(b);

class TargetReader {
  readonly skipped = new Map<string, number>();
  readonly procs: ProcDef[] = [];
  private readonly procByCode = new Map<string, ProcDef>();
  private readonly comments = new Map<string, string>();

  /** Voice and language for the speech blocks that follow. */
  private voice = { VOICE: 'female', LANGUAGE: 'English' };

  constructor(private readonly src: SbTarget) {
    // Often set once, in another script than the one that speaks.
    for (const b of Object.values(src.blocks).reverse()) if (!isPrimitive(b)) this.setVoice(b);
    for (const c of Object.values(src.comments ?? {}))
      if (c.blockId && c.text.trim()) this.comments.set(c.blockId, c.text);
    for (const b of Object.values(src.blocks))
      if (!isPrimitive(b) && b.opcode === 'procedures_prototype') this.proc(b.mutation ?? {});
    for (const b of Object.values(src.blocks))
      if (!isPrimitive(b) && b.opcode === 'procedures_call') this.proc(b.mutation ?? {});
  }

  private proc(m: Record<string, unknown>): ProcDef {
    const code = String(m.proccode ?? 'block');
    const known = this.procByCode.get(code);
    if (known) return known;
    const list = (v: unknown): string[] => {
      const parsed: unknown = typeof v === 'string' ? JSON.parse(v) : v;
      return Array.isArray(parsed) ? parsed.map(String) : [];
    };
    const ids = list(m.argumentids);
    const names = list(m.argumentnames);
    const taken: string[] = [];
    let i = 0;
    const parts: ProcDef['parts'] = code.split(/(?<!\\)(%[sbn])/).flatMap((p): ProcDef['parts'] => {
      if (!/^%[sbn]$/.test(p)) return p.trim() ? [{ kind: 'label', text: p.trim().replaceAll('\\%', '%') }] : [];
      const name = uniqueName(names[i] ?? `input${i + 1}`, taken);
      taken.push(name);
      return [{ kind: 'arg', id: ids[i++] ?? uid(), name, type: p === '%b' ? 'boolean' : 'string' }];
    });
    const def: ProcDef = { id: uid(), parts, warp: String(m.warp) === 'true' };
    this.procByCode.set(code, def);
    this.procs.push(def);
    return def;
  }

  private skip(opcode: string): void {
    this.skipped.set(opcode, (this.skipped.get(opcode) ?? 0) + 1);
  }

  scripts(): Script[] {
    const out: Script[] = [];
    for (const [id, b] of Object.entries(this.src.blocks)) {
      if (isPrimitive(b)) {
        const v = this.primitive(b);
        if (isBlock(v)) out.push({ x: Number(b[3]) || 0, y: Number(b[4]) || 0, blocks: [v] });
      } else if (b.topLevel && !b.shadow) {
        const before = { ...this.voice };
        const blocks = this.stack(id);
        this.voice = before;
        if (blocks.length) out.push({ x: b.x ?? 0, y: b.y ?? 0, blocks });
      }
    }
    if (!out.length) return out;
    // Shift everything so the first script starts near the corner, and use our reading order.
    const left = Math.min(...out.map((s) => s.x));
    const top = Math.min(...out.map((s) => s.y));
    return out.map((s) => ({ ...s, x: s.x - left + 40, y: s.y - top + 40 })).sort((a, b) => a.y - b.y || a.x - b.x);
  }

  /** What a dropdown of Scratch's speech blocks is set to. */
  private choice(b: SbBlock, input: string): string {
    const menu = this.src.blocks[String(b.inputs[input]?.[1])];
    return menu && !isPrimitive(menu) && menu.shadow ? String(Object.values(menu.fields)[0]?.[0] ?? '') : '';
  }
  /** Scratch sets voice and language with blocks of their own; ours carry both. */
  private setVoice(b: SbBlock): boolean {
    if (b.opcode === 'text2speech_setVoiceBlock') {
      const v = this.choice(b, 'VOICE');
      if (v) this.voice.VOICE = v === 'TENOR' || v === 'GIANT' ? 'male' : 'female';
      return !!v;
    }
    const v = b.opcode === 'text2speech_setLanguageBlock' && this.choice(b, 'LANGUAGE');
    if (v === 'de') this.voice.LANGUAGE = 'German';
    if (v === 'en') this.voice.LANGUAGE = 'English';
    return v === 'de' || v === 'en';
  }

  private stack(first: string | null): BlockNode[] {
    const out: BlockNode[] = [];
    const seen = new Set<string>();
    // A note on a block we cannot read moves on to the next one.
    let carried = '';
    for (let id = first; id && !seen.has(id);) {
      seen.add(id);
      const b = this.src.blocks[id];
      if (!b || isPrimitive(b)) break;
      if (this.setVoice(b)) {
        const note = this.comments.get(id);
        if (note) carried += `${carried ? '\n' : ''}${note}`;
        id = b.next;
        continue;
      }
      const made = this.block(id, b);
      if (made) {
        if (carried) made.comment = made.comment ? `${carried}\n${made.comment}` : carried;
        carried = '';
        out.push(made);
      } else {
        this.skip(b.opcode);
        carried += `${carried ? '\n' : ''}(${b.opcode} could not be imported)`;
      }
      id = b.next;
    }
    const last = out.at(-1);
    if (carried && last) last.comment = last.comment ? `${last.comment}\n${carried}` : carried;
    return out;
  }

  private primitive(p: Primitive): Value {
    const [kind, a, id] = p;
    if (kind === 12) return { id: uid(), op: 'data_variable', fields: { VARIABLE: String(id) } };
    if (kind === 13) return { id: uid(), op: 'data_list', fields: { LIST: String(id) } };
    return String(a ?? '');
  }

  private input(b: SbBlock, name: string): Value {
    const raw = b.inputs[name]?.[1];
    if (raw === undefined || raw === null) return null;
    if (isPrimitive(raw)) return this.primitive(raw);
    const child = this.src.blocks[raw];
    if (!child) return null;
    if (isPrimitive(child)) return this.primitive(child);
    // Dropdown menus are little blocks of their own with a single field.
    if (child.shadow && !MAP[child.opcode]) return word(Object.values(child.fields)[0]?.[0]);
    const made = this.block(raw, child);
    if (!made) this.skip(child.opcode);
    return made;
  }

  private block(id: string, b: SbBlock): BlockNode | null {
    const comment = this.comments.get(id);
    const base = { id: uid(), ...(comment ? { comment } : {}) };
    if (b.opcode === 'procedures_definition') {
      const proto = this.src.blocks[String(b.inputs.custom_block?.[1])];
      if (!proto || isPrimitive(proto)) return null;
      return { ...base, op: PROC_DEF, fields: { PROC: this.proc(proto.mutation ?? {}).id } };
    }
    if (b.opcode === 'procedures_call') {
      const def = this.proc(b.mutation ?? {});
      const callIds: string[] = JSON.parse(String(b.mutation?.argumentids ?? '[]')) as string[];
      const inputs: Record<string, Value> = {};
      def.parts
        .filter((p) => p.kind === 'arg')
        .forEach((p, i) => (inputs[p.id] = this.input(b, callIds[i] ?? p.id) ?? (p.type === 'boolean' ? null : '')));
      return { ...base, op: PROC_CALL, fields: { PROC: def.id }, inputs };
    }
    if (b.opcode === 'argument_reporter_string_number' || b.opcode === 'argument_reporter_boolean')
      return {
        ...base,
        op: b.opcode.endsWith('boolean') ? PROC_ARG_BOOL : PROC_ARG,
        fields: { NAME: String(b.fields.VALUE?.[0]) },
      };

    const [op, ...slots] = (MAP[b.opcode] ?? '').split(' ');
    const spec = op ? SPEC_BY_OP.get(op) : undefined;
    if (!spec) return null;
    const node: BlockNode = { ...base, op: spec.op };
    for (const slot of slots) {
      const [theirs, ours = theirs] = slot.split(':') as [string, string?];
      const arg = spec.args[ours];
      if (!arg) continue;
      if (arg.kind === 'stack')
        (node.stacks ??= {})[ours] = this.stack((b.inputs[theirs]?.[1] as string | null | undefined) ?? null);
      else if (arg.kind === 'var' || arg.kind === 'list')
        (node.fields ??= {})[ours] = String(b.fields[theirs]?.[1] ?? '');
      else if (arg.kind === 'field') {
        const raw = word(b.fields[theirs]?.[0]);
        const allowed = closedMenu(arg.menu);
        (node.fields ??= {})[ours] = allowed
          ? (allowed.find((x) => x === raw || x === raw.toLowerCase()) ?? arg.def)
          : raw;
      } else (node.inputs ??= {})[ours] = this.input(b, theirs) ?? (arg.kind === 'bool' ? null : '');
    }
    if (op === 'sound_speak') node.fields = { ...this.voice };
    return node;
  }
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
};
const dataUrl = (bytes: Uint8Array, format: string): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${MIME[format] ?? 'application/octet-stream'};base64,${btoa(s)}`;
};

/** Width and height in the picture's own pixels. */
export type Measure = (data: string, format: 'svg' | 'png') => Promise<{ width: number; height: number }>;

export interface Imported {
  project: Project;
  /** What could not be carried over, in plain words. */
  warnings: string[];
}

export async function importSb3(file: Uint8Array, name: string, measure: Measure): Promise<Imported> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(file);
  } catch {
    throw new Error(tr('This file is not a readable .sb3 project.'));
  }
  const json = files['project.json'];
  if (!json) throw new Error(tr('This .sb3 file has no project inside.'));
  const src = JSON.parse(strFromU8(json)) as SbProject;
  if (!Array.isArray(src.targets) || !src.targets.some((t) => t.isStage))
    throw new Error(tr('This project was made with an older Scratch version. Open and save it in Scratch 3 first.'));

  const warnings: string[] = [];
  const skipped = new Map<string, number>();
  let usesPen = false;
  const order = [...src.targets].sort(
    (a, b) => Number(b.isStage) - Number(a.isStage) || (a.layerOrder ?? 0) - (b.layerOrder ?? 0),
  );
  const targets: Target[] = [];

  for (const t of order) {
    const reader = new TargetReader(t);
    const scripts = reader.scripts();
    for (const [k, n] of reader.skipped) skipped.set(k, (skipped.get(k) ?? 0) + n);
    usesPen ||= Object.values(t.blocks).some((b) => !isPrimitive(b) && b.opcode.startsWith('pen_'));

    const costumes = await Promise.all(
      t.costumes.map(async (c): Promise<Costume | null> => {
        const bytes = files[c.md5ext ?? `${c.assetId}.${c.dataFormat}`];
        if (!bytes) {
          warnings.push(
            tr('The picture "{{name}}" of {{sprite}} is missing from the file.', { name: c.name, sprite: t.name }),
          );
          return null;
        }
        const svg = c.dataFormat === 'svg';
        const data = svg ? strFromU8(bytes) : dataUrl(bytes, c.dataFormat);
        const size = await measure(data, svg ? 'svg' : 'png');
        const res = svg ? 1 : (c.bitmapResolution ?? 1);
        return {
          id: uid(),
          name: c.name,
          format: svg ? 'svg' : 'png',
          data,
          width: size.width / res,
          height: size.height / res,
          cx: (c.rotationCenterX ?? size.width / 2) / res,
          cy: (c.rotationCenterY ?? size.height / 2) / res,
        };
      }),
    );
    const sounds = t.sounds.flatMap((s): Sound[] => {
      const bytes = files[s.md5ext ?? `${s.assetId}.${s.dataFormat}`];
      if (!bytes) {
        warnings.push(
          tr('The sound "{{name}}" of {{sprite}} is missing from the file.', { name: s.name, sprite: t.name }),
        );
        return [];
      }
      return [
        {
          id: uid(),
          name: s.name,
          data: dataUrl(bytes, s.dataFormat),
          duration: s.rate && s.sampleCount ? s.sampleCount / s.rate : 0,
        },
      ];
    });
    const kept = costumes.filter((c) => c !== null);
    if (!kept.length)
      kept.push({
        id: uid(),
        name: 'empty',
        format: 'svg',
        data: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
        width: 1,
        height: 1,
        cx: 0,
        cy: 0,
      });
    const styles: RotationStyle[] = ['all around', 'left-right', "don't rotate"];
    targets.push(
      newTarget(t.isStage ? 'Stage' : t.name, kept, {
        isStage: t.isStage,
        scripts,
        procs: reader.procs,
        sounds,
        costume: Math.min(t.currentCostume, kept.length - 1),
        variables: Object.entries(t.variables).map(([id, [n, value]]) => ({ id, name: n, value })),
        lists: Object.entries(t.lists).map(([id, [n, value]]) => ({ id, name: n, value })),
        notes: Object.values(t.comments ?? {})
          .filter((c) => !c.blockId && c.text.trim())
          .map((c) => ({ id: uid(), x: c.x ?? 0, y: c.y ?? 0, width: c.width, height: c.height, text: c.text })),
        volume: t.volume,
        x: t.x ?? 0,
        y: t.y ?? 0,
        size: t.size ?? 100,
        direction: t.direction ?? 90,
        visible: t.visible ?? true,
        draggable: t.draggable ?? false,
        rotationStyle: styles.find((s) => s === t.rotationStyle) ?? 'all around',
      }),
    );
  }

  const monitors = (src.monitors ?? []).flatMap((m): Monitor[] => {
    if (!m.visible) return [];
    const owner = m.spriteName ? targets.find((t) => t.name === m.spriteName) : targets[0];
    const data = m.opcode === 'data_variable' || m.opcode === 'data_listcontents';
    const op = data ? (m.opcode === 'data_variable' ? 'data_variable' : 'data_list') : MAP[m.opcode]?.split(' ')[0];
    if (!owner || !op) return [];
    const param = data ? m.id : word(Object.values(m.params)[0]).toLowerCase();
    return [
      {
        id: uid(),
        op,
        targetId: owner.id,
        param,
        mode: m.mode === 'slider' || m.mode === 'large' ? m.mode : 'normal',
        min: m.sliderMin ?? 0,
        max: m.sliderMax ?? 100,
        x: m.x ?? 5,
        y: m.y ?? 5,
      },
    ];
  });

  const cloud = src.targets.flatMap((t) =>
    Object.values(t.variables)
      .filter((v) => v[2])
      .map((v) => v[0]),
  );
  if (cloud.length)
    warnings.push(
      tr('Cloud variables are not shared online here. They keep their value in this browser only: {{names}}.', {
        names: cloud.join(', '),
      }),
    );

  if (skipped.size) {
    const total = [...skipped.values()].reduce((a, b) => a + b, 0);
    warnings.unshift(
      tr('Blocks that could not be imported ({{n}}): {{list}}.', { n: total, list: [...skipped.keys()].join(', ') }),
    );
  }
  const now = Date.now();
  return {
    project: { id: uid(), name, createdAt: now, updatedAt: now, targets, monitors, extensions: usesPen ? ['pen'] : [] },
    warnings,
  };
}
