import * as Blockly from 'blockly/core';
import { tb } from '../../i18n';
import {
  isBlock,
  uid,
  type BlockNode,
  type Note,
  type ProcDef,
  type Script,
  type Target,
  type Value,
} from '../../model/types';
import { PROC_CALL, PROC_DEF, SPEC_BY_OP, type Arg } from '../spec';
import { stateX, SLOT_COLOR, SLOT_FIELD, SLOT_NUM, SLOT_TEXT, menuType } from './define';
import { firstOption } from './fields';

type State = Blockly.serialization.blocks.State;

// ---- our tree → Blockly ----

function shadow(arg: Arg, value: string): State | undefined {
  switch (arg.kind) {
    case 'num':
      return { type: SLOT_NUM, fields: { [SLOT_FIELD]: value } };
    case 'str':
      return { type: SLOT_TEXT, fields: { [SLOT_FIELD]: value } };
    case 'color':
      return { type: SLOT_COLOR, fields: { [SLOT_FIELD]: value } };
    case 'menu':
      return { type: menuType(arg.menu), fields: { [SLOT_FIELD]: value } };
    default:
      return undefined;
  }
}

function input(arg: Arg, v: Value | undefined): NonNullable<State['inputs']>[string] | null {
  if (isBlock(v)) {
    // Keep a slot underneath, so pulling the reporter out leaves something to type in.
    const under = shadow(arg, 'def' in arg ? arg.def : '');
    // Reporters never contain custom block calls, so no definitions are needed here.
    return { block: blockState(v, []), ...(under ? { shadow: under } : {}) };
  }
  const s = shadow(arg, v ?? '');
  return s ? { shadow: s } : null;
}

function blockState(b: BlockNode, procs: readonly ProcDef[]): State {
  const state: State = { type: b.op, id: b.id };
  if (b.comment) state.icons = { comment: { text: b.comment, pinned: false, width: 200, height: 90 } };
  const inputs: NonNullable<State['inputs']> = {};
  const add = (name: string, arg: Arg, v: Value | undefined) => {
    const made = input(arg, v);
    if (made) inputs[name] = made;
  };
  if (b.op === PROC_DEF || b.op === PROC_CALL) {
    const proc = procs.find((p) => p.id === b.fields?.PROC);
    if (proc) state.extraState = structuredClone(proc);
    if (b.op === PROC_CALL)
      for (const p of proc?.parts ?? [])
        if (p.kind === 'arg')
          add(p.id, p.type === 'boolean' ? { kind: 'bool' } : { kind: 'str', def: '' }, b.inputs?.[p.id]);
  } else {
    if (b.fields) state.fields = { ...b.fields };
    for (const [name, arg] of Object.entries(SPEC_BY_OP.get(b.op)?.args ?? {})) {
      if (arg.kind === 'stack') {
        const first = stackState(b.stacks?.[name] ?? [], procs);
        if (first) inputs[name] = { block: first };
      } else if (arg.kind !== 'field' && arg.kind !== 'var' && arg.kind !== 'list') add(name, arg, b.inputs?.[name]);
    }
  }
  if (Object.keys(inputs).length) state.inputs = inputs;
  return state;
}

export function stackState(blocks: readonly BlockNode[], procs: readonly ProcDef[]): State | null {
  return blocks.reduceRight<State | null>(
    (next, b) => ({ ...blockState(b, procs), ...(next ? { next: { block: next } } : {}) }),
    null,
  );
}

/**
 * Our x counts from the start of the first line in reading direction, so scripts are laid out the same in every
 * language: to the right of the origin, or to the left of it in Arabic.
 */
export function toWorkspace(target: Target, ws: Blockly.WorkspaceSvg): { [key: string]: unknown } {
  return {
    blocks: {
      languageVersion: 0,
      blocks: target.scripts.flatMap((s) => {
        const first = stackState(s.blocks, target.procs);
        return first ? [{ ...first, x: ws.RTL ? stateX(ws, -s.x) : s.x, y: s.y }] : [];
      }),
    },
    workspaceComments: target.notes.map((n) => ({ ...n, x: ws.RTL ? stateX(ws, -n.x) : n.x })),
  };
}

const withoutId = ({ id: _id, ...state }: State): State => state;

/** A block for the palette, filled with its default values. */
export function paletteState(op: string, fields?: Record<string, string>): State {
  const node: BlockNode = { id: uid(), op, fields: { ...fields }, inputs: {} };
  for (const [name, arg] of Object.entries(SPEC_BY_OP.get(op)!.args)) {
    if (arg.kind === 'field') node.fields![name] ??= arg.def || firstOption(arg.menu);
    else if (arg.kind === 'menu') node.inputs![name] = arg.def || firstOption(arg.menu);
    else if ('def' in arg) node.inputs![name] = arg.kind === 'str' ? tb(arg.def) : arg.def;
  }
  return withoutId(blockState(node, []));
}
export const paletteCall = (proc: ProcDef): State =>
  withoutId(blockState({ id: '', op: PROC_CALL, fields: { PROC: proc.id } }, [proc]));

// ---- Blockly → our tree ----

/** Reads one block; `procs` collects the custom blocks it refers to. */
export function readBlock(b: Blockly.Block, procs: Map<string, ProcDef>): BlockNode {
  const node: BlockNode = { id: b.id, op: b.type };
  const comment = b.getCommentText();
  if (comment) node.comment = comment;
  if (b.type === PROC_DEF || b.type === PROC_CALL) {
    const { proc } = b as unknown as { proc: ProcDef };
    procs.set(proc.id, proc);
    node.fields = { PROC: proc.id };
    if (b.type === PROC_DEF) return node;
  }
  for (const inp of b.inputList) {
    for (const f of inp.fieldRow)
      if (f.name && f.SERIALIZABLE) (node.fields ??= {})[f.name] = String(f.getValue() ?? '');
    if (!inp.connection) continue;
    const child = inp.connection.targetBlock();
    if (inp.type === Blockly.inputs.inputTypes.STATEMENT) (node.stacks ??= {})[inp.name] = readStack(child, procs);
    else
      (node.inputs ??= {})[inp.name] =
        !child || child.isInsertionMarker()
          ? null
          : child.isShadow()
            ? String(child.getFieldValue(SLOT_FIELD) ?? '')
            : readBlock(child, procs);
  }
  return node;
}

export function readStack(first: Blockly.Block | null, procs: Map<string, ProcDef>): BlockNode[] {
  const out: BlockNode[] = [];
  for (let b = first; b; b = b.getNextBlock()) if (!b.isInsertionMarker()) out.push(readBlock(b, procs));
  return out;
}

export function fromWorkspace(ws: Blockly.WorkspaceSvg): {
  scripts: Script[];
  notes: Note[];
  procs: Map<string, ProcDef>;
} {
  const procs = new Map<string, ProcDef>();
  const ours = (x: number): number => Math.round(ws.RTL ? -x : x) || 0;
  const scripts = ws
    .getTopBlocks(false)
    .map((b): Script => {
      const { x, y } = b.getRelativeToSurfaceXY();
      return { x: ours(x), y: Math.round(y), blocks: readStack(b, procs) };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const notes = ws.getTopComments().map((c): Note => {
    const { x, y } = c.getRelativeToSurfaceXY();
    const { width, height } = c.getSize();
    return {
      id: c.id,
      x: ours(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
      text: c.getText(),
    };
  });
  return { scripts, notes, procs };
}
