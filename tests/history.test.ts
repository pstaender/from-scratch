import { describe, expect, it } from 'vitest';
import { newProject, newTarget } from '../src/model/factory';
import type { Project, Target } from '../src/model/types';
import { EditHistory } from '../src/store/history';

const edit = (p: Project, patch: Partial<Target>, i = 1): Project => ({
  ...p,
  targets: p.targets.map((t, j) => (j === i ? { ...t, ...patch } : t)),
});
const start = (): Project => {
  const p = newProject();
  return edit(p, { variables: [{ id: 'v', name: 'score', value: 0 }] });
};
const sprite = (p: Project): Target => p.targets[1]!;

describe('undo and redo', () => {
  it('goes back and forth', () => {
    const h = new EditHistory();
    const [a, b] = [start(), edit(start(), { name: 'Other' })];
    h.record(a, b);
    expect(h.travel(-1, b, '')!.project.targets.map((t) => t.name)).toEqual(a.targets.map((t) => t.name));
    expect(h.canUndo).toBe(false);
    expect(sprite(h.travel(1, a, '')!.project).name).toBe('Other');
    expect(h.travel(1, a, '')).toBeNull();
  });
  it('leaves alone what a program has changed', () => {
    const h = new EditHistory();
    const a = start();
    const b = edit(a, { volume: 20 });
    h.record(a, b);
    const now = edit(b, { x: 77, variables: [{ id: 'v', name: 'score', value: 9 }] });
    const t = sprite(h.travel(-1, now, '')!.project);
    expect([t.volume, t.x, t.variables[0]!.value]).toEqual([sprite(a).volume, 77, 9]);
  });
  it('brings back a deleted sprite and points at it', () => {
    const h = new EditHistory();
    const a = start();
    const b = { ...a, targets: a.targets.slice(0, 1) };
    h.record(a, b);
    const step = h.travel(-1, b, a.targets[0]!.id)!;
    expect(sprite(step.project)).toEqual(sprite(a));
    expect(step.place).toEqual({ targetId: sprite(a).id });
  });
  it('selects a costume that comes back', () => {
    const h = new EditHistory();
    const a = start();
    expect(sprite(a).costumes.length).toBeGreaterThan(1);
    const b = edit(a, { costumes: sprite(a).costumes.slice(0, -1) });
    h.record(a, b);
    const step = h.travel(-1, b, '')!;
    expect(step.place?.tab).toBe('costumes');
    expect(sprite(step.project).costume).toBe(sprite(a).costumes.length - 1);
  });
  it('joins quick edits of one kind, and edits made together', () => {
    const h = new EditHistory();
    const p = [0, 1, 2, 3].map((x) => edit(start(), { x: x * 10 }));
    h.record(p[0]!, p[1]!, 'typing', 0);
    h.record(p[1]!, p[2]!, 'typing', 1000);
    h.record(p[2]!, p[3]!, 'typing', 9000);
    expect(sprite(h.travel(-1, p[3]!, '')!.project).x).toBe(20);
    expect(sprite(h.travel(-1, p[2]!, '')!.project).x).toBe(0);
    h.clear();
    h.together(() => {
      h.record(p[0]!, p[1]!);
      h.record(p[1]!, p[2]!);
    });
    expect(sprite(h.travel(-1, p[2]!, '')!.project).x).toBe(0);
    expect(h.canUndo).toBe(false);
  });
  it('ignores edits that change nothing, and keeps the way forward then', () => {
    const h = new EditHistory();
    const a = start();
    const b = edit(a, { x: 5 });
    h.record(a, b);
    h.travel(-1, b, '');
    h.record(a, edit(a, { scripts: structuredClone(sprite(a).scripts) }));
    expect(h.canRedo).toBe(true);
    h.record(a, edit(a, { x: 6 }));
    expect(h.canRedo).toBe(false);
  });
  it('forgets the oldest steps when pictures get too large', () => {
    const h = new EditHistory();
    let p: Project = { ...start(), targets: [...start().targets, newTarget('Big', sprite(start()).costumes)] };
    for (let i = 0; i < 5; i++) {
      const next = edit(p, { costumes: [{ ...sprite(p).costumes[0]!, data: String(i).repeat(40e6) }] });
      h.record(p, next);
      p = next;
    }
    let steps = 0;
    while (h.travel(-1, p, '')) steps++;
    expect(steps).toBeLessThan(5);
    expect(steps).toBeGreaterThan(0);
  });
});
