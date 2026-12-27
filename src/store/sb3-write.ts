import { strToU8, zipSync, type Zippable } from 'fflate';
import { SPRITE_MENUS } from '../blocks/menus';
import { PROC_ARG, PROC_ARG_BOOL, PROC_CALL, PROC_DEF, SPEC_BY_OP, type Arg, type MenuId } from '../blocks/spec';
import {
  isBlock,
  uid,
  type BlockNode,
  type Monitor,
  type ProcDef,
  type Project,
  type Target,
  type Value,
} from '../model/types';
import { md5 } from './md5';
import { MAP, WORDS, type Measure } from './sb3';

/** Writes a project as a Scratch 3 file (`.sb3`): the way back from `sb3.ts`. */

interface Theirs {
  opcode: string;
  /** Our slot name → theirs. */
  slots: Map<string, string>;
}
const BACK = new Map<string, Theirs>(
  Object.entries(MAP).map(([opcode, line]) => {
    const [op, ...slots] = line.split(' ');
    return [
      op!,
      {
        opcode,
        slots: new Map(
          slots.map((s) => {
            const [theirs, ours = theirs] = s.split(':') as [string, string?];
            return [ours, theirs];
          }),
        ),
      },
    ];
  }),
);
const WORDS_BACK = new Map(Object.entries(WORDS).map(([theirs, ours]) => [ours, theirs]));

/** The little menu block that sits in each dropdown slot: its opcode and field. */
const MENUS: Partial<Record<MenuId, [opcode: string, field: string]>> = {
  goto: ['motion_goto_menu', 'TO'],
  glideto: ['motion_glideto_menu', 'TO'],
  towards: ['motion_pointtowards_menu', 'TOWARDS'],
  costume: ['looks_costume', 'COSTUME'],
  backdropSwitch: ['looks_backdrops', 'BACKDROP'],
  sound: ['sound_sounds_menu', 'SOUND_MENU'],
  clone: ['control_create_clone_of_menu', 'CLONE_OPTION'],
  touching: ['sensing_touchingobjectmenu', 'TOUCHINGOBJECTMENU'],
  distance: ['sensing_distancetomenu', 'DISTANCETOMENU'],
  key: ['sensing_keyoptions', 'KEY_OPTION'],
  ofObject: ['sensing_of_object_menu', 'OBJECT'],
  penParam: ['pen_menu_colorParam', 'colorParam'],
};
/** Dropdowns whose stored values are in capitals. */
const CAPITALS = new Set<MenuId>(['looksEffect', 'soundEffect', 'greaterThan', 'current']);

/** Number slots with a stricter kind than "any number" (4): 5 positive, 6 whole, 7 integer, 8 angle. */
const NUMBER_KINDS: Record<string, number> = {
  'control_wait DURATION': 5,
  'control_repeat TIMES': 6,
  'operator_letterof LETTER': 6,
  'looks_golayers NUM': 7,
  'data_delete INDEX': 7,
  'data_insert INDEX': 7,
  'data_replace INDEX': 7,
  'data_item INDEX': 7,
  'motion_point DIRECTION': 8,
};

const menuValue = (menu: MenuId, v: string): string =>
  SPRITE_MENUS.has(menu) || menu === 'soundEffect' || menu === 'current'
    ? (WORDS_BACK.get(v) ?? (CAPITALS.has(menu) ? v.toUpperCase() : v))
    : CAPITALS.has(menu)
      ? v.toUpperCase()
      : v;
const messageId = (name: string): string => `broadcastMsgId-${name}`;

type Json = Record<string, unknown>;

/** Scratch's speech blocks that stand in front of the one that speaks: opcode, slot, menu block and field. */
const VOICE_BLOCKS: Record<string, [slot: string, menu: string, field: string]> = {
  text2speech_setVoiceBlock: ['VOICE', 'text2speech_menu_voices', 'voices'],
  text2speech_setLanguageBlock: ['LANGUAGE', 'text2speech_menu_languages', 'languages'],
};
const voiceBlocks = (b: BlockNode): BlockNode[] => [
  { id: '', op: 'text2speech_setVoiceBlock', fields: { VALUE: b.fields?.VOICE === 'male' ? 'TENOR' : 'ALTO' } },
  { id: '', op: 'text2speech_setLanguageBlock', fields: { VALUE: b.fields?.LANGUAGE === 'German' ? 'de' : 'en' } },
];
type Primitive = [number, ...unknown[]];

class TargetWriter {
  readonly blocks: Record<string, Json | Primitive> = {};
  readonly comments: Record<string, Json> = {};
  usesPen = false;
  usesSpeech = false;
  private readonly names: Map<string, string>;

  constructor(
    private readonly t: Target,
    stage: Target,
    private readonly messages: Set<string>,
  ) {
    this.names = new Map([...stage.variables, ...stage.lists, ...t.variables, ...t.lists].map((v) => [v.id, v.name]));
    for (const s of t.scripts) this.script(s.blocks, s.x, s.y);
    for (const n of t.notes) this.comment(null, n.text, n);
  }

  private comment(
    blockId: string | null,
    text: string,
    at: { x: number; y: number; width: number; height: number },
  ): string {
    const id = uid();
    this.comments[id] = { blockId, x: at.x, y: at.y, width: at.width, height: at.height, minimized: false, text };
    return id;
  }

  private script(blocks: readonly BlockNode[], x: number, y: number): void {
    const [first] = blocks;
    if (!first) return;
    const data = blocks.length === 1 && this.data(first);
    if (data) return void (this.blocks[uid()] = [...data, x, y] as Primitive);
    const id = this.stack(blocks, null)!;
    Object.assign(this.blocks[id]!, { topLevel: true, x, y });
    for (const c of Object.values(this.comments)) if (c.blockId && c.x === null) Object.assign(c, { x: x + 260, y });
  }

  /** Variables and lists as values are a short form, not a block. */
  private data(b: BlockNode): Primitive | null {
    if (b.op !== 'data_variable' && b.op !== 'data_list') return null;
    const id = b.fields?.VARIABLE ?? b.fields?.LIST ?? '';
    return [b.op === 'data_variable' ? 12 : 13, this.names.get(id) ?? '', id];
  }

  private stack(all: readonly BlockNode[], parent: string | null): string | null {
    // Scratch sets the voice and the language with blocks of their own.
    const blocks = all.flatMap((b) => (b.op === 'sound_speak' ? [...voiceBlocks(b), b] : [b]));
    const ids = blocks.map(() => uid());
    blocks.forEach((b, i) => this.block(b, ids[i]!, ids[i - 1] ?? parent, ids[i + 1] ?? null));
    return ids[0] ?? null;
  }

  private add(id: string, opcode: string, parent: string | null, more: Json = {}): Json {
    return (this.blocks[id] = {
      opcode,
      next: null,
      parent,
      inputs: {},
      fields: {},
      shadow: false,
      topLevel: false,
      ...more,
    });
  }

  /** What shows in an empty or literal slot. */
  private shadow(arg: Arg, value: string, parent: string, where: string): Primitive | string | null {
    if (arg.kind === 'num') return [NUMBER_KINDS[where] ?? 4, value];
    if (arg.kind === 'str') return [10, value];
    if (arg.kind === 'color') return [9, value];
    if (arg.kind !== 'menu') return null;
    if (arg.menu === 'broadcast') {
      this.messages.add(value);
      return [11, value, messageId(value)];
    }
    const [opcode, field] = MENUS[arg.menu]!;
    const id = uid();
    this.add(id, opcode, parent, { shadow: true, fields: { [field]: [menuValue(arg.menu, value), null] } });
    return id;
  }

  private input(arg: Arg, v: Value | undefined, parent: string, where = ''): unknown[] | null {
    if (!isBlock(v)) {
      const s = this.shadow(arg, v ?? '', parent, where);
      return s === null ? null : [1, s];
    }
    let inner: Primitive | string | null = this.data(v);
    if (!inner) this.block(v, (inner = uid()), parent, null);
    const s = this.shadow(arg, 'def' in arg ? arg.def : '', parent, where);
    return s === null ? [2, inner] : [3, inner, s];
  }

  private mutation(p: ProcDef, more: Json = {}): Json {
    const args = p.parts.filter((x) => x.kind === 'arg');
    return {
      tagName: 'mutation',
      children: [],
      proccode: p.parts
        .map((x) => (x.kind === 'label' ? x.text.replaceAll('%', '\\%') : x.type === 'boolean' ? '%b' : '%s'))
        .join(' '),
      argumentids: JSON.stringify(args.map((a) => a.id)),
      warp: String(p.warp),
      ...more,
    };
  }

  private block(b: BlockNode, id: string, parent: string | null, next: string | null): void {
    const inputs: Json = {};
    const fields: Json = {};
    const comment = b.comment
      ? { comment: this.comment(id, b.comment, { x: null as never, y: null as never, width: 200, height: 120 }) }
      : {};
    const put = (opcode: string, more: Json = {}) =>
      void this.add(id, opcode, parent, { next, inputs, fields, ...comment, ...more });

    if (b.op === PROC_ARG || b.op === PROC_ARG_BOOL) {
      fields.VALUE = [b.fields?.NAME ?? '', null];
      return put(b.op === PROC_ARG ? 'argument_reporter_string_number' : 'argument_reporter_boolean');
    }
    if (b.op === PROC_DEF || b.op === PROC_CALL) {
      const proc = this.t.procs.find((p) => p.id === b.fields?.PROC);
      if (!proc) throw new Error(`Custom block ${b.fields?.PROC} is missing`);
      const args = proc.parts.filter((x) => x.kind === 'arg');
      if (b.op === PROC_CALL) {
        for (const a of args) {
          const made = this.input(
            a.type === 'boolean' ? { kind: 'bool' } : { kind: 'str', def: '' },
            b.inputs?.[a.id],
            id,
          );
          if (made) inputs[a.id] = made;
        }
        return put('procedures_call', { mutation: this.mutation(proc) });
      }
      const proto = uid();
      inputs.custom_block = [1, proto];
      put('procedures_definition');
      const slots: Json = {};
      for (const a of args) {
        const arg = uid();
        this.add(arg, a.type === 'boolean' ? 'argument_reporter_boolean' : 'argument_reporter_string_number', proto, {
          shadow: true,
          fields: { VALUE: [a.name, null] },
        });
        slots[a.id] = [1, arg];
      }
      const names = {
        argumentnames: JSON.stringify(args.map((a) => a.name)),
        argumentdefaults: JSON.stringify(args.map((a) => (a.type === 'boolean' ? 'false' : ''))),
      };
      this.add(proto, 'procedures_prototype', id, {
        shadow: true,
        inputs: slots,
        mutation: this.mutation(proc, names),
      });
      return;
    }

    // Scratch cannot write on the stage; a speech bubble at least shows what is meant.
    if (b.op === 'text_show') {
      inputs.MESSAGE = this.input({ kind: 'str', def: '' }, b.inputs?.TEXT, id);
      return put('looks_say');
    }

    const voice = VOICE_BLOCKS[b.op];
    if (voice) {
      const [slot, opcode, field] = voice;
      const menu = uid();
      inputs[slot] = [1, menu];
      put(b.op);
      this.add(menu, opcode, id, { shadow: true, fields: { [field]: [b.fields?.VALUE, null] } });
      return;
    }

    const theirs = BACK.get(b.op);
    const spec = SPEC_BY_OP.get(b.op);
    if (!theirs || !spec) throw new Error(`Block ${b.op} cannot be written`);
    this.usesPen ||= spec.cat === 'pen';
    this.usesSpeech ||= b.op === 'sound_speak';
    for (const [ours, slot] of theirs.slots) {
      const arg = spec.args[ours]!;
      if (arg.kind === 'stack') {
        const first = this.stack(b.stacks?.[ours] ?? [], id);
        if (first) inputs[slot] = [2, first];
      } else if (arg.kind === 'var' || arg.kind === 'list') {
        const v = b.fields?.[ours] ?? '';
        fields[slot] = [this.names.get(v) ?? '', v];
      } else if (arg.kind === 'field') {
        const v = b.fields?.[ours] ?? '';
        if (arg.menu === 'broadcast') this.messages.add(v);
        fields[slot] = arg.menu === 'broadcast' ? [v, messageId(v)] : [menuValue(arg.menu, v), null];
      } else {
        const made = this.input(arg, b.inputs?.[ours], id, `${b.op} ${ours}`);
        if (made) inputs[slot] = made;
      }
    }
    put(
      theirs.opcode,
      b.op === 'control_stop'
        ? {
            mutation: {
              tagName: 'mutation',
              children: [],
              hasnext: String(b.fields?.WHAT === 'other scripts in sprite'),
            },
          }
        : {},
    );
  }
}

const FORMATS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};
function unpack(url: string): { bytes: Uint8Array; format: string } {
  const [head = '', body = ''] = url.split(',', 2);
  const type = /^data:([^;]+)/.exec(head)?.[1] ?? '';
  return {
    bytes: Uint8Array.from(atob(body), (c) => c.charCodeAt(0)),
    format: FORMATS[type] ?? (type.startsWith('image/') ? 'png' : 'wav'),
  };
}

function monitor(m: Monitor, project: Project): Json[] {
  const owner = project.targets.find((t) => t.id === m.targetId);
  const isList = m.op === 'data_list';
  const data = isList || m.op === 'data_variable';
  const held = data ? [...(owner?.variables ?? []), ...(owner?.lists ?? [])].find((v) => v.id === m.param) : undefined;
  const theirs = BACK.get(m.op);
  if (!owner || (data ? !held : !theirs)) return [];
  const spec = SPEC_BY_OP.get(m.op)!;
  const [slot, arg] = Object.entries(spec.args)[0] ?? [];
  const field = slot && arg?.kind === 'field' ? { [theirs!.slots.get(slot)!]: menuValue(arg.menu, m.param) } : {};
  const bound = data ? !owner.isStage : spec.only === 'sprite' || m.op === 'sound_volume';
  return [
    {
      id: data ? m.param : [bound ? owner.name : '', theirs!.opcode, m.param].filter(Boolean).join('_'),
      mode: isList ? 'list' : m.mode === 'normal' ? 'default' : m.mode,
      opcode: isList ? 'data_listcontents' : data ? 'data_variable' : theirs!.opcode,
      params: data ? { [isList ? 'LIST' : 'VARIABLE']: held!.name } : field,
      spriteName: bound && !owner.isStage ? owner.name : null,
      value: isList ? held!.value : (held?.value ?? 0),
      width: 0,
      height: 0,
      x: m.x,
      y: m.y,
      visible: true,
      ...(isList
        ? {}
        : { sliderMin: m.min, sliderMax: m.max, isDiscrete: Number.isInteger(m.min) && Number.isInteger(m.max) }),
    },
  ];
}

export async function writeSb3(project: Project, measure: Measure): Promise<Uint8Array<ArrayBuffer>> {
  const files: Zippable = {};
  const keep = (bytes: Uint8Array, dataFormat: string): Json => {
    const assetId = md5(bytes);
    const md5ext = `${assetId}.${dataFormat}`;
    // Pictures and sounds are packed already, except drawings.
    files[md5ext] = [bytes, { level: dataFormat === 'svg' || dataFormat === 'wav' ? 6 : 0 }];
    return { assetId, md5ext, dataFormat };
  };
  const stage = project.targets[0]!;
  const messages = new Set<string>();
  let usesPen = false;
  let usesSpeech = false;

  const targets = await Promise.all(
    project.targets.map(async (t, layerOrder): Promise<Json> => {
      const w = new TargetWriter(t, stage, messages);
      usesPen ||= w.usesPen;
      usesSpeech ||= w.usesSpeech;
      return {
        isStage: t.isStage,
        name: t.isStage ? 'Stage' : t.name,
        variables: Object.fromEntries(
          t.variables.map((v) => [
            v.id,
            t.isStage && v.name.startsWith('☁') ? [v.name, v.value, true] : [v.name, v.value],
          ]),
        ),
        lists: Object.fromEntries(t.lists.map((l) => [l.id, [l.name, l.value]])),
        broadcasts: {},
        blocks: w.blocks,
        comments: w.comments,
        currentCostume: t.costume,
        costumes: await Promise.all(
          t.costumes.map(async (c) => {
            const svg = c.format === 'svg';
            const { bytes, format } = svg ? { bytes: strToU8(c.data), format: 'svg' } : unpack(c.data);
            const pixels = svg ? c.width : (await measure(c.data, 'png')).width;
            const res = svg ? 1 : Math.max(1, Math.round(pixels / c.width));
            return {
              name: c.name,
              ...(svg ? {} : { bitmapResolution: res }),
              ...keep(bytes, format),
              rotationCenterX: c.cx * res,
              rotationCenterY: c.cy * res,
            };
          }),
        ),
        sounds: t.sounds.map((s) => {
          const { bytes, format } = unpack(s.data);
          const wav = format === 'wav' && bytes.length > 28;
          const rate = wav ? new DataView(bytes.buffer).getUint32(24, true) : 44100;
          return { name: s.name, ...keep(bytes, format), rate, sampleCount: Math.round(s.duration * rate) };
        }),
        volume: t.volume,
        layerOrder,
        ...(t.isStage
          ? { tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null }
          : {
              visible: t.visible,
              x: t.x,
              y: t.y,
              size: t.size,
              direction: t.direction,
              draggable: t.draggable,
              rotationStyle: t.rotationStyle,
            }),
      };
    }),
  );
  targets[0]!.broadcasts = Object.fromEntries([...messages].filter(Boolean).map((m) => [messageId(m), m]));

  const json = {
    targets,
    monitors: project.monitors.flatMap((m) => monitor(m, project)),
    extensions: [...(usesPen ? ['pen'] : []), ...(usesSpeech ? ['text2speech'] : [])],
    meta: { semver: '3.0.0', vm: '0.2.0', agent: 'From Scratch' },
  };
  return zipSync({ 'project.json': strToU8(JSON.stringify(json)), ...files });
}
