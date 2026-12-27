import { beforeAll, describe, expect, it, vi } from 'vitest';
import { compile } from '../src/code';
import { newProject } from '../src/model/factory';
import type { Scalar, Script } from '../src/model/types';
import type { VM as VMType } from '../src/vm/vm';

let VM: typeof VMType;
let clock = 0;
beforeAll(async () => {
  // Just enough canvas for the runtime; pixels are covered by the browser test.
  const ctx: unknown = new Proxy(
    {},
    {
      get: (_, k) => (k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => undefined),
      set: () => true,
    },
  );
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  vi.stubGlobal(
    'Image',
    class {
      complete = false;
      addEventListener() {}
    },
  );
  ({ VM } = await import('../src/vm/vm'));
});

/** Compiles Python for the sprite, presses the flag and runs some frames of 1/30 s. */
function run(code: string, frames = 5) {
  const project = newProject();
  const r = compile(code, project, project.targets[1]!, 'py');
  if (!r.ok) throw new Error(r.errors[0]!.message);
  project.targets[1] = { ...project.targets[1]!, ...r.patch };
  const vm = new VM();
  clock = 0;
  vm.now = () => clock;
  vm.load(project);
  vm.greenFlag();
  const step = (n: number) => {
    for (let i = 0; i < n; i++) {
      (vm as unknown as { frame: () => void }).frame();
      clock += 1000 / 30;
    }
  };
  step(frames);
  const sprite = vm.actors.find((a) => !a.def.isStage && !a.isClone)!;
  const get = (name: string): Scalar | Scalar[] | undefined => {
    const v = sprite.def.variables.find((x) => x.name === name);
    return v ? sprite.vars.get(v.id) : sprite.lists.get(sprite.def.lists.find((x) => x.name === name)!.id);
  };
  return { vm, sprite, get, step };
}
const flag = (body: string) =>
  `@when_flag_clicked\ndef go():\n${body
    .trim()
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n')}\n`;

describe('runtime', () => {
  it('names events readably in Python', () => {
    for (const name of ['when_i_start_as_clone', 'when_i_receive("x")', 'when_this_sprite_clicked'])
      expect(() => run(`@${name}\ndef f():\n    show()\n`)).not.toThrow();
  });
  it('does arithmetic, text and comparisons the Scratch way', () => {
    const { get } = run(
      flag(`
a = -7 % 3
b = "10" + ""
c = 0
if "Apple" == "apple" and "10" > 9:
    c = 1
d = letter_of(2, "apple")
e = sin(30)
f = round(2.5) + 1 / 4
`),
    );
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map((x) => get(x))).toEqual([2, '10', '1', 'p', 0.5, 3.25]);
  });
  it('handles lists counted from 1', () => {
    const { get } = run(
      flag(`
bag = [5, 6, 7]
bag.insert_item(1, "x")
bag.delete_item(2)
bag.replace_item("last", 9)
n = bag.item_number(6)
has = 0
if 9 in bag:
    has = len(bag)
`),
    );
    expect(get('bag')).toEqual(['x', '6', '9']);
    expect([get('n'), get('has')]).toEqual([2, 3]);
  });
  it('moves, one loop pass per frame', () => {
    const { sprite, step } = run(flag('for _ in range(10):\n    move(10)'), 3);
    expect(sprite.x).toBeCloseTo(30);
    step(20);
    expect(sprite.x).toBeCloseTo(100);
  });
  it('runs custom blocks at once without screen refresh, and recursion keeps its inputs', () => {
    const { sprite, get } = run(
      `${flag('jump(4)')}\n@no_screen_refresh\ndef jump(n):\n    for _ in range(50):\n        change_y(1)\n    if n > 1:\n        jump(n - 1)\n    trace.append(n)\n\ntrace = []\n`,
      1,
    );
    expect(sprite.y).toBe(200);
    expect(get('trace')).toEqual([1, 2, 3, '4']);
  });
  it('waits, glides and broadcasts', () => {
    const { get, step, sprite } = run(
      `${flag('seen = []\nbroadcast_and_wait("go")\nseen.append("after")\nglide_to_xy(1, 100, 0)\nseen.append("there")')}\n@when_i_receive("GO")\ndef on_go():\n    wait(0.5)\n    seen.append("received")\n`,
      10,
    );
    expect(get('seen')).toEqual([]);
    step(10);
    expect(get('seen')).toEqual(['received', 'after']);
    expect(sprite.x).toBeGreaterThan(0);
    step(40);
    expect(get('seen')).toEqual(['received', 'after', 'there']);
    expect(sprite.x).toBe(100);
  });
  it('gives clones their own variables and removes them', () => {
    const { vm, get, step } = run(
      `${flag('mine = 1\ncreate_clone_of("myself")\ncreate_clone_of("myself")')}\n@when_i_start_as_clone\ndef c():\n    mine += 5\n    wait(1)\n    delete_this_clone()\n`,
      3,
    );
    expect(vm.actors.filter((a) => a.isClone)).toHaveLength(2);
    expect(get('mine')).toBe('1');
    step(40);
    expect(vm.actors.filter((a) => a.isClone)).toHaveLength(0);
  });
  it('stops scripts, custom blocks and everything', () => {
    const { vm, get } = run(
      `${flag('a = 0\nearly()\na += 1\nstop("other scripts in sprite")\na += 1\nstop("all")')}\n${flag('while True:\n    b = 1')}\ndef early():\n    return\n`,
    );
    expect(get('a')).toBe(2);
    expect(vm.running).toBe(false);
  });
  it('keeps running values when the project is edited', () => {
    const { vm, sprite, get } = run(flag('score = 5\nset_x(42)'));
    const p = vm.project;
    vm.sync({ ...p, targets: p.targets.map((t, i) => (i === 1 ? { ...t, y: 7 } : t)) });
    expect([sprite.x, sprite.y, get('score')]).toEqual([42, 7, '5']);
    expect(vm.snapshot().targets[1]).toMatchObject({ x: 42, y: 7 });
  });

  describe('edits during a run', () => {
    /** Starts one version, swaps in another one, and lets that go on. */
    const edit = (before: string, after: string, frames = 5) => {
      const r = run(before, 3);
      const p = r.vm.project;
      const c = compile(after, p, p.targets[1]!, 'py');
      if (!c.ok) throw new Error(c.errors[0]!.message);
      r.vm.sync({ ...p, targets: p.targets.map((t, i) => (i === 1 ? { ...t, ...c.patch } : t)) });
      const { x, y } = r.sprite;
      r.step(frames);
      return { ...r, dx: r.sprite.x - x, dy: r.sprite.y - y };
    };
    it('uses new values in a running loop', () => {
      const { dx, dy } = edit(flag('while True:\n    change_x(1)'), flag('while True:\n    change_x(-3)'));
      expect([dx, dy]).toEqual([-15, 0]);
    });
    it('runs blocks that were added and skips removed ones', () => {
      expect(
        edit(flag('while True:\n    change_x(1)'), flag('while True:\n    change_x(1)\n    change_y(2)')),
      ).toMatchObject({ dx: 5, dy: 10 });
      expect(
        edit(flag('while True:\n    change_x(1)\n    change_y(2)'), flag('while True:\n    change_y(2)')),
      ).toMatchObject({ dx: 0, dy: 10 });
      expect(edit(flag('while True:\n    pass'), flag('while True:\n    change_y(1)'))).toMatchObject({ dy: 5 });
    });
    it('goes on behind a waiting block', () => {
      const { dx } = edit(flag('wait(0.2)'), flag('wait(0.2)\nchange_x(50)'), 10);
      expect(dx).toBe(50);
    });
    it('looks at changed conditions', () => {
      const { get } = edit(flag('n = 0\nwait_until(n > 5)\nn = 9'), flag('n = 0\nwait_until(n < 5)\nn = 9'));
      expect(get('n')).toBe('9');
    });
    it('ends a loop that was deleted, and goes on after it', () => {
      const { dx, dy, vm } = edit(flag('for _ in range(1000):\n    change_x(1)\nhide()'), flag('change_y(5)\nhide()'));
      expect(dx).toBeLessThanOrEqual(1);
      expect(dy).toBe(0);
      expect(vm.running).toBe(false);
    });
    it('ends a waiting block that was removed', () => {
      expect(edit(flag('wait(100)\nchange_x(50)'), flag('change_x(50)')).dx).toBe(50);
      const say = edit(flag('say_for("hi", 100)\nchange_x(50)'), flag('change_x(50)'));
      expect([say.dx, say.sprite.bubble]).toEqual([50, null]);
      const ask = edit(flag('ask_and_wait("name?")\nchange_x(50)'), flag('change_x(50)'));
      expect([ask.dx, ask.vm.question]).toEqual([50, null]);
    });
    it('stops blocks that were moved out of the script', () => {
      const r = run(flag('while True:\n    change_x(1)\n    change_y(1)'), 3);
      const move = (change: (s: Script) => Script[]) => {
        const p = r.vm.project;
        r.vm.sync({
          ...p,
          targets: p.targets.map((t, i) => (i === 1 ? { ...t, scripts: t.scripts.flatMap(change) } : t)),
        });
      };
      move((s) => [
        { ...s, blocks: s.blocks.slice(0, 1) },
        { ...s, blocks: s.blocks.slice(1) },
      ]);
      const { x } = r.sprite;
      r.step(5);
      expect([r.sprite.x, r.vm.running]).toEqual([x, false]);
    });
    it('follows custom blocks', () => {
      const code = (n: number) => `${flag('while True:\n    hop(1)')}\ndef hop(n):\n    change_y(${n})\n`;
      expect(edit(code(1), code(4)).dy).toBe(20);
    });
    it('reaches clones', () => {
      const code = (n: number) =>
        `${flag('create_clone_of("myself")')}\n@when_i_start_as_clone\ndef c():\n    while True:\n        change_x(${n})\n`;
      const r = edit(code(1), code(10));
      const clone = r.vm.actors.find((a) => a.isClone)!;
      expect(clone.x).toBeGreaterThanOrEqual(50);
    });
  });
});

describe('show text', () => {
  const show = (text: string) => `show_text("${text}", "Arial", "bold", 40, "#ff0000", "white border")`;
  it('stays when the program stops and goes at the next start', () => {
    const { vm, sprite } = run(flag(show('Hi')));
    expect(sprite.text).toMatchObject({ text: 'Hi', style: 'bold', size: 40, color: 'rgb(255 0 0)' });
    vm.stopAll();
    expect(sprite.text?.text).toBe('Hi');
    vm.greenFlag();
    expect(sprite.text).toBeNull();
  });
  it('is removed by an empty text', () => {
    expect(run(flag(`${show('Hi')}\n${show('')}`)).sprite.text).toBeNull();
  });
});
