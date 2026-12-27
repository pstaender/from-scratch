import type { Project, Target } from '../model/types';
import type { MenuId } from './spec';

const KEYS = [
  'space',
  'up arrow',
  'down arrow',
  'right arrow',
  'left arrow',
  'enter',
  'any',
  ...'abcdefghijklmnopqrstuvwxyz0123456789',
];

const STATIC: Partial<Record<MenuId, readonly string[]>> = {
  rotationStyle: ['left-right', "don't rotate", 'all around'],
  looksEffect: ['color', 'fisheye', 'whirl', 'pixelate', 'mosaic', 'brightness', 'ghost'],
  frontBack: ['front', 'back'],
  forwardBackward: ['forward', 'backward'],
  numberName: ['number', 'name'],
  soundEffect: ['pitch', 'pan left/right'],
  voice: ['female', 'male'],
  speechLanguage: ['English', 'German'],
  key: KEYS,
  greaterThan: ['loudness', 'timer'],
  stop: ['all', 'this script', 'other scripts in sprite'],
  dragMode: ['draggable', 'not draggable'],
  current: ['year', 'month', 'date', 'day of week', 'hour', 'minute', 'second'],
  mathop: ['abs', 'floor', 'ceiling', 'sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'ln', 'log', 'e ^', '10 ^'],
  penParam: ['color', 'saturation', 'brightness', 'transparency'],
  // What to use where one is missing: src/vm/fonts.ts.
  font: ['Arial', 'Verdana', 'Trebuchet MS', 'Times New Roman', 'Georgia', 'Courier New', 'Comic Sans MS', 'Impact'],
  textStyle: ['regular', 'bold', 'italic', 'strikethrough'],
  textAlign: ['left', 'center', 'right'],
  textEffect: ['no effect', 'drop shadow', 'white border'],
};

/** Choices that must match exactly; anything else is a mistake worth reporting in code. */
export const closedMenu = (menu: MenuId): readonly string[] | null => STATIC[menu] ?? null;

/** Menus whose entries are sprite names, so renaming a sprite has to update them. */
export const SPRITE_MENUS: ReadonlySet<MenuId> = new Set<MenuId>([
  'goto',
  'glideto',
  'towards',
  'clone',
  'touching',
  'distance',
  'ofObject',
]);

/** Entries that belong to the editor and get translated; everything else is a name from the project. */
const FIXED = new Set([
  'random position',
  'mouse-pointer',
  'edge',
  'myself',
  'Stage',
  'next backdrop',
  'previous backdrop',
  'random backdrop',
  'x position',
  'y position',
  'direction',
  'costume #',
  'costume name',
  'size',
  'volume',
  'backdrop #',
  'backdrop name',
]);
export const isBuiltIn = (menu: MenuId, entry: string): boolean =>
  !!STATIC[menu] ||
  ((SPRITE_MENUS.has(menu) || menu === 'backdropSwitch' || menu === 'ofProperty') && FIXED.has(entry));

export function broadcastNames(project: Project): string[] {
  const used = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      const b = value as { op?: string; fields?: Record<string, string>; inputs?: Record<string, unknown> };
      if (b.op === 'event_receive' && b.fields?.MESSAGE) used.add(b.fields.MESSAGE);
      if (b.op?.startsWith('event_broadcast') && typeof b.inputs?.MESSAGE === 'string') used.add(b.inputs.MESSAGE);
      Object.values(value).forEach(visit);
    }
  };
  visit(project.targets.map((t) => t.scripts));
  return [...used].sort();
}

export function menuOptions(menu: MenuId, project: Project, target: Target): string[] {
  const fixed = STATIC[menu];
  if (fixed) return [...fixed];
  const stage = project.targets[0]!;
  const others = project.targets.filter((t) => !t.isStage && t.id !== target.id).map((t) => t.name);
  switch (menu) {
    case 'goto':
    case 'glideto':
    case 'towards':
      return ['random position', 'mouse-pointer', ...others];
    case 'distance':
      return ['mouse-pointer', ...others];
    case 'touching':
      return ['mouse-pointer', 'edge', ...others];
    case 'clone':
      return target.isStage ? others : ['myself', ...others];
    case 'costume':
      return target.costumes.map((c) => c.name);
    case 'backdrop':
      return stage.costumes.map((c) => c.name);
    case 'backdropSwitch':
      return [...stage.costumes.map((c) => c.name), 'next backdrop', 'previous backdrop', 'random backdrop'];
    case 'sound':
      return target.sounds.map((x) => x.name);
    case 'broadcast':
      return [...new Set(['message1', ...broadcastNames(project)])];
    case 'ofObject':
      return ['Stage', ...project.targets.filter((t) => !t.isStage).map((t) => t.name)];
    case 'ofProperty': {
      const names = new Set([
        'x position',
        'y position',
        'direction',
        'costume #',
        'costume name',
        'size',
        'volume',
        'backdrop #',
        'backdrop name',
      ]);
      for (const t of project.targets) for (const x of t.variables) names.add(x.name);
      return [...names];
    }
    default:
      return [];
  }
}
