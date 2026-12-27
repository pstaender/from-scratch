/** The project model. Everything here is plain JSON so it can go straight into IndexedDB. */

/** A literal (always kept as text, like in the block's input field), a nested reporter, or an empty slot. */
export type Value = string | BlockNode | null;

/** One block. This tree is the single source of truth: blocks, JavaScript and Python are all views of it. */
export interface BlockNode {
  id: string;
  op: string;
  /** Static dropdowns, variable / list ids, custom block ids. */
  fields?: Record<string, string>;
  /** Slots that take a literal or a reporter. */
  inputs?: Record<string, Value>;
  /** C-shaped mouths. */
  stacks?: Record<string, BlockNode[]>;
  /** Shown as a note on the block and as comment lines above the statement in code. */
  comment?: string;
}

export interface Script {
  x: number;
  y: number;
  blocks: BlockNode[];
}

/** A comment that belongs to no block. */
export interface Note {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}

export type Scalar = string | number | boolean;

export interface Variable {
  id: string;
  name: string;
  value: Scalar;
}

export interface ListVar {
  id: string;
  name: string;
  value: Scalar[];
}

export type ProcPart =
  { kind: 'label'; text: string } | { kind: 'arg'; id: string; name: string; type: 'string' | 'boolean' };

/** A custom block ("My Blocks"). */
export interface ProcDef {
  id: string;
  parts: ProcPart[];
  /** Run without screen refresh. */
  warp: boolean;
}

export interface Costume {
  id: string;
  name: string;
  format: 'svg' | 'png';
  /** SVG source, or a PNG data URL. */
  data: string;
  /** Size in stage units. */
  width: number;
  height: number;
  /** Rotation centre in stage units, from the top left. */
  cx: number;
  cy: number;
  /** Set for pixel art, which is drawn without smoothing: how many pixels of the PNG make up one drawn pixel. */
  pixel?: number | undefined;
}

export interface Sound {
  id: string;
  name: string;
  /** WAV data URL. */
  data: string;
  /** Seconds. */
  duration: number;
}

export type RotationStyle = 'all around' | 'left-right' | "don't rotate";

export interface Target {
  id: string;
  isStage: boolean;
  name: string;
  scripts: Script[];
  notes: Note[];
  variables: Variable[];
  lists: ListVar[];
  procs: ProcDef[];
  costumes: Costume[];
  costume: number;
  sounds: Sound[];
  volume: number;
  x: number;
  y: number;
  size: number;
  direction: number;
  visible: boolean;
  draggable: boolean;
  rotationStyle: RotationStyle;
}

export interface Monitor {
  id: string;
  op: string;
  targetId: string | null;
  /** Variable / list id, or the dropdown choice of the reporter. */
  param: string;
  mode: 'normal' | 'large' | 'slider';
  min: number;
  max: number;
  x: number;
  y: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** targets[0] is always the stage; the rest are sprites. */
  targets: Target[];
  monitors: Monitor[];
  extensions: string[];
}

export const STAGE_W = 480;
export const STAGE_H = 360;

export const uid = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join('');

export const isBlock = (v: Value | undefined): v is BlockNode => typeof v === 'object' && v !== null;

/** Visits every block in a stack, including nested ones. */
export function walk(blocks: readonly BlockNode[], visit: (b: BlockNode) => void): void {
  for (const block of blocks) {
    visit(block);
    for (const v of Object.values(block.inputs ?? {})) if (isBlock(v)) walk([v], visit);
    for (const s of Object.values(block.stacks ?? {})) walk(s, visit);
  }
}

export const cloneBlocks = (blocks: readonly BlockNode[]): BlockNode[] => {
  const copy = structuredClone(blocks) as BlockNode[];
  walk(copy, (b) => (b.id = uid()));
  return copy;
};

export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  const stem = base.replace(/\d+$/, '') || base;
  let n = 2;
  while (used.has(`${stem}${n}`)) n++;
  return `${stem}${n}`;
}
