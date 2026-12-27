import type { Costume, Project, Sound, Target } from '../model/types';
import { LIVE_PROPS } from '../vm/actor';

/** One edit. Projects share everything that stays the same, so keeping both sides costs little. */
interface Step {
  before: Project;
  after: Project;
  /** Edits with the same key in quick succession are one step, such as the letters of a word. */
  key: string | undefined;
  at: number;
  /** Characters of the pictures and sounds that only this step still holds. */
  weight: number;
}

const MAX_STEPS = 100;
const MAX_WEIGHT = 200e6;
const PAUSE = 1500;

type Media = Costume | Sound;
const media = (p: Project): Media[] => p.targets.flatMap((t): Media[] => [...t.costumes, ...t.sounds]);
function weigh(a: Project, b: Project): number {
  const [x, y] = [new Set(media(a)), new Set(media(b))];
  const only = (from: Set<Media>, other: Set<Media>) =>
    [...from].reduce((n, m) => n + (other.has(m) ? 0 : m.data.length), 0);
  return only(x, y) + only(y, x);
}

const sameMedia = (a: Media, b: Media): boolean => {
  if (a === b) return true;
  const [x, y] = [a, b] as unknown as Record<string, unknown>[];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => x![k] === y![k]);
};
const sameList = (a: readonly Media[], b: readonly Media[]): boolean =>
  a === b || (a.length === b.length && a.every((m, i) => sameMedia(m, b[i]!)));
const sameData = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function sameTarget(a: Target, b: Target): boolean {
  if (a === b) return true;
  const { costumes, sounds, ...rest } = a;
  const { costumes: costumes2, sounds: sounds2, ...rest2 } = b;
  return sameList(costumes, costumes2) && sameList(sounds, sounds2) && sameData(rest, rest2);
}
const same = (a: Project, b: Project): boolean =>
  a.name === b.name &&
  sameData(a.extensions, b.extensions) &&
  sameData(a.monitors, b.monitors) &&
  a.targets.length === b.targets.length &&
  a.targets.every((t, i) => sameTarget(t, b.targets[i]!));

/**
 * The project `goal`, but with what programs have changed since: positions, variables and so on follow `now`
 * unless the step from `from` to `goal` is what changed them.
 */
export function carry(goal: Project, from: Project, now: Project): Project {
  const targets = goal.targets.map((t): Target => {
    const old = from.targets.find((x) => x.id === t.id);
    const live = now.targets.find((x) => x.id === t.id);
    // A deleted sprite comes back the way it was.
    if (!old || !live) return t;
    const values = <T extends { id: string; value: unknown }>(list: T[], before: T[], current: T[]): T[] =>
      list.map((v) => {
        const [a, b] = [before.find((x) => x.id === v.id), current.find((x) => x.id === v.id)];
        return a && b && sameData(a.value, v.value) ? { ...v, value: b.value } : v;
      });
    const out: Target = {
      ...t,
      variables: values(t.variables, old.variables, live.variables),
      lists: values(t.lists, old.lists, live.lists),
    };
    for (const p of LIVE_PROPS) if (t[p] === old[p]) (out as unknown as Record<string, unknown>)[p] = live[p];
    out.costume = Math.max(0, Math.min(out.costume, out.costumes.length - 1));
    return out;
  });
  const monitors = sameData(goal.monitors, from.monitors) ? now.monitors : goal.monitors;
  return { ...goal, targets, monitors: monitors.filter((m) => targets.some((t) => t.id === m.targetId)) };
}

export interface Place {
  targetId: string;
  tab?: 'code' | 'costumes' | 'sounds';
  costume?: number;
}
/** Where the difference shows, so that nobody undoes something out of sight. `current` wins if it is affected. */
export function placeOf(goal: Project, from: Project, current: string): Place | null {
  const places = goal.targets.flatMap((t): Place[] => {
    const old = from.targets.find((x) => x.id === t.id);
    if (!old) return [{ targetId: t.id }];
    if (sameTarget(t, old)) return [];
    if (!sameList(t.costumes, old.costumes)) {
      const costume = t.costumes.findIndex((c) => {
        const x = old.costumes.find((o) => o.id === c.id);
        return !x || !sameMedia(c, x);
      });
      return [{ targetId: t.id, tab: 'costumes', ...(costume < 0 ? {} : { costume }) }];
    }
    if (!sameList(t.sounds, old.sounds)) return [{ targetId: t.id, tab: 'sounds' }];
    const blocks = !sameData([t.scripts, t.notes], [old.scripts, old.notes]);
    return [{ targetId: t.id, ...(blocks ? { tab: 'code' as const } : {}) }];
  });
  return places.find((p) => p.targetId === current) ?? places[0] ?? null;
}

/** All edits of the open project, for undo and redo. */
export class EditHistory {
  private past: Step[] = [];
  private future: Step[] = [];
  /** While set, all edits become one step. */
  private group: string | undefined;

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  clear(): void {
    this.past = [];
    this.future = [];
  }
  together<T>(edits: () => T): T {
    this.group = `group ${performance.now()}`;
    try {
      return edits();
    } finally {
      this.group = undefined;
    }
  }
  record(before: Project, after: Project, key?: string, now = Date.now()): void {
    // Blockly also reports changes that make no difference in the end.
    if (same(before, after)) return;
    const name = this.group ?? key;
    const last = this.past.at(-1);
    if (last && name && last.key === name && !this.future.length && now - last.at < PAUSE) {
      Object.assign(last, { after, at: now, weight: weigh(last.before, after) });
      return;
    }
    this.future = [];
    this.past.push({ before, after, key: name, at: now, weight: weigh(before, after) });
    let weight = this.past.reduce((n, s) => n + s.weight, 0);
    while (this.past.length > 1 && (this.past.length > MAX_STEPS || weight > MAX_WEIGHT))
      weight -= this.past.shift()!.weight;
  }
  /** The project one step back (-1) or forward (1), and where to look. */
  travel(by: -1 | 1, now: Project, current: string): { project: Project; place: Place | null } | null {
    const [take, give] = by < 0 ? [this.past, this.future] : [this.future, this.past];
    const step = take.pop();
    if (!step) return null;
    // Whatever is typed next is a step of its own.
    step.key = undefined;
    give.push(step);
    const [goal, from] = by < 0 ? [step.before, step.after] : [step.after, step.before];
    const place = placeOf(goal, from, current);
    const project = carry(goal, from, now);
    if (place?.costume !== undefined)
      project.targets = project.targets.map((t) => (t.id === place.targetId ? { ...t, costume: place.costume! } : t));
    return { project, place };
  }
}
