import type { Chain } from './lasting';
import type { Costume, Project, RotationStyle, Scalar, Target } from '../model/types';

export type EffectName = 'color' | 'fisheye' | 'whirl' | 'pixelate' | 'mosaic' | 'brightness' | 'ghost';
export const noEffects = (): Record<EffectName, number> => ({
  color: 0,
  fisheye: 0,
  whirl: 0,
  pixelate: 0,
  mosaic: 0,
  brightness: 0,
  ghost: 0,
});

export interface Pen {
  down: boolean;
  /** 0..100 */
  color: number;
  saturation: number;
  brightness: number;
  transparency: number;
  size: number;
}

/** What "show text" writes on the stage. */
export interface ShownText {
  text: string;
  font: string;
  style: string;
  x: number;
  y: number;
  size: number;
  color: string;
  /** Where x is in each line: at its start, middle or end. */
  align: 'left' | 'center' | 'right';
  effect: string;
}

/** The properties that are written back to the project while it runs. */
export const LIVE_PROPS = [
  'x',
  'y',
  'size',
  'direction',
  'visible',
  'draggable',
  'rotationStyle',
  'costume',
  'volume',
] as const;
export type LiveProp = (typeof LIVE_PROPS)[number];

/** A sprite, the stage, or a clone, while the project is open. */
export class Actor {
  x: number;
  y: number;
  size: number;
  direction: number;
  visible: boolean;
  draggable: boolean;
  rotationStyle: RotationStyle;
  costume: number;
  volume: number;
  effects = noEffects();
  soundEffects = { pitch: 0, pan: 0 };
  bubble: { text: string; think: boolean } | null = null;
  text: ShownText | null = null;
  pen: Pen = { down: false, color: 58, saturation: 78, brightness: 84, transparency: 0, size: 1 };
  vars = new Map<string, Scalar>();
  lists = new Map<string, Scalar[]>();
  dead = false;
  /** Which blocks changed what, see `lasting.ts`. */
  readonly marks = new Map<string, Chain>();

  constructor(
    public def: Target,
    readonly isClone = false,
  ) {
    this.x = def.x;
    this.y = def.y;
    this.size = def.size;
    this.direction = def.direction;
    this.visible = def.visible;
    this.draggable = def.draggable;
    this.rotationStyle = def.rotationStyle;
    this.costume = def.costume;
    this.volume = def.volume;
    for (const v of def.variables) this.vars.set(v.id, v.value);
    for (const l of def.lists) this.lists.set(l.id, [...l.value]);
  }

  get currentCostume(): Costume | undefined {
    return this.def.costumes[this.costume] ?? this.def.costumes[0];
  }

  clone(): Actor {
    const c = new Actor(this.def, true);
    for (const p of LIVE_PROPS) (c as unknown as Record<LiveProp, unknown>)[p] = this[p];
    c.effects = { ...this.effects };
    c.soundEffects = { ...this.soundEffects };
    c.pen = { ...this.pen };
    c.vars = new Map(this.vars);
    c.lists = new Map([...this.lists].map(([k, v]) => [k, [...v]]));
    return c;
  }
}

export const findTarget = (project: Project, name: string): Target | undefined =>
  name === 'Stage' ? project.targets[0] : project.targets.find((t) => !t.isStage && t.name === name);
