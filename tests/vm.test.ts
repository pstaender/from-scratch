import { beforeAll, describe, expect, it, vi } from 'vitest';
import { compile } from '../src/code';
import { newProject } from '../src/model/factory';
import { SPECS } from '../src/blocks/spec';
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
      decode() {
        return Promise.resolve();
      }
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
  const show = (text: string) =>
    `show_text("${text}", 10, -20, "Arial", "bold", 40, "#ff0000", "center", "white border")`;
  it('stays when the program stops and goes at the next start', () => {
    const { vm, sprite } = run(flag(show('Hi')));
    expect(sprite.text).toMatchObject({ text: 'Hi', x: 10, y: -20, style: 'bold', size: 40, color: 'rgb(255 0 0)' });
    vm.stopAll();
    expect(sprite.text?.text).toBe('Hi');
    vm.greenFlag();
    expect(sprite.text).toBeNull();
  });
  it('is removed by an empty text', () => {
    expect(run(flag(`${show('Hi')}\n${show('')}`)).sprite.text).toBeNull();
  });
});

describe('edits show at once', () => {
  /** Runs a script, then changes its code and says what the sprite is like without another start. */
  const edit = (before: string, after: string, frames = 5) => {
    const r = run(before.includes('def go') ? before : flag(before), frames);
    const to = (code: string) => {
      const project = r.vm.snapshot();
      const target = project.targets[1]!;
      const c = compile(code.includes('def go') ? code : flag(code), project, target, 'py');
      if (!c.ok) throw new Error(c.errors[0]!.message);
      r.vm.sync({ ...project, targets: [project.targets[0]!, { ...target, ...c.patch }] });
    };
    to(after);
    return { ...r, to };
  };
  const text = (t: string, more = '0, 0, "Arial", "bold", 40, "#ff0000", "center", "no effect"') =>
    `show_text("${t}", ${more})`;

  it('covers every block', async () => {
    const { LASTING } = await import('../src/vm/lasting');
    // Read their values while they run, or do something once that cannot be taken back. Think twice before adding one.
    const others = [
      ...['looks_sayfor', 'looks_thinkfor', 'control_wait', 'control_repeat', 'control_repeatuntil', 'sensing_ask'],
      ...['control_if', 'control_ifelse', 'control_waituntil', 'control_stop', 'control_createclone'],
      ...['sound_play', 'sound_playuntildone', 'sound_speak', 'event_broadcast', 'event_broadcastwait'],
      ...['sound_stopall', 'sensing_resettimer', 'pen_clear', 'pen_stamp'],
      ...['data_show', 'data_hide', 'data_showlist', 'data_hidelist'],
      ...['data_add', 'data_delete', 'data_deleteall', 'data_insert', 'data_replace'],
    ];
    const open = SPECS.filter((s) => s.shape === 'stack');
    expect(open.map((s) => s.op).filter((op) => !LASTING[op] && !others.includes(op))).toEqual([]);
  });
  it('for text, in every attribute, after the program has ended', () => {
    const { vm, sprite, to } = edit(
      text('Hi'),
      text('Ho', '30, 40, "Georgia", "italic", 50, "#00ff00", "right", "drop shadow"'),
    );
    expect(vm.running).toBe(false);
    expect(sprite.text).toEqual({
      ...{ text: 'Ho', x: 30, y: 40, font: 'Georgia', style: 'italic', size: 50 },
      ...{ color: 'rgb(0 255 0)', align: 'right', effect: 'drop shadow' },
    });
    to('pass');
    expect(sprite.text).toBeNull();
    to(text('Back'));
  });
  it.each([
    ['set_x(10)', 'set_x(20)', { x: 20 }],
    ['go_to_xy(10, 10)', 'go_to_xy(10, 50)', { x: 10, y: 50 }],
    ['go_to_xy(10, 10)\nchange_y(5)', 'go_to_xy(20, 10)\nchange_y(5)', { x: 20, y: 15 }],
    // As if it had been so from the start, not once more on top.
    ['move(10)', 'move(50)', { x: 50 }],
    ['change_x(10)\nchange_x(5)', 'change_x(10)\nchange_x(7)', { x: 17 }],
    ['turn_right(15)', 'turn_right(30)', { direction: 120 }],
    ['point_in_direction(0)', 'point_in_direction(45)', { direction: 45 }],
    ['set_size(100)', 'set_size(50)', { size: 50 }],
    ['set_volume(100)', 'set_volume(30)', { volume: 30 }],
    ['say("a")', 'say("b")', { bubble: { text: 'b', think: false } }],
    ['glide_to_xy(0.01, 10, 0)', 'glide_to_xy(0.01, 60, 0)', { x: 60 }],
    // A later block decides.
    ['set_size(100)\nset_size(80)', 'set_size(50)\nset_size(80)', { size: 80 }],
  ])('%s becomes %s', (before, after, now) => {
    expect(edit(before, after).sprite).toMatchObject(now);
  });
  it.each([
    ['move(10)', 'pass', { x: 0 }],
    ['move(10)\nmove(20)', 'move(20)', { x: 20 }],
    ['set_x(10)\nchange_x(5)', 'change_x(5)', { x: 5 }],
    ['set_x(10)\nchange_x(5)', 'set_x(30)\nchange_x(5)', { x: 35 }],
    ['set_x(10)\nset_x(70)', 'set_x(70)', { x: 70 }],
    ['set_x(10)\nset_x(70)', 'set_x(10)', { x: 10 }],
    ['hide()', 'pass', { visible: true }],
    ['set_size(100)\nset_size(50)', 'set_size(100)', { size: 100 }],
    ['turn_right(100)\nturn_right(50)', 'turn_right(50)', { direction: 140 }],
    ['say("a")\nsay("b")', 'say("a")', { bubble: { text: 'a', think: false } }],
    ['next_costume()', 'pass', { costume: 0 }],
    ['if 1 < 2:\n    set_x(9)', 'pass', { x: 0 }],
    ['for i in range(3):\n    move(10)', 'pass', { x: 0 }],
    ['for i in range(3):\n    hide()\n    set_y(4)', 'pass', { visible: true, y: 0 }],
  ])('deleting: %s becomes %s', (before, after, now) => {
    const { vm, step } = run(flag(before), 10);
    const old = vm.snapshot();
    const r = compile(flag(after), old, old.targets[1]!, 'py');
    if (!r.ok) throw new Error(r.errors[0]!.message);
    const was = Object.fromEntries(Object.keys(now).map((k) => [k, vm.actors[1]![k as keyof (typeof vm.actors)[1]]]));
    vm.sync({ ...old, targets: [old.targets[0]!, { ...old.targets[1]!, ...r.patch }] });
    expect(vm.actors[1]).toMatchObject(now);
    // Undo brings the same blocks back, and with them what they did.
    const gone = vm.snapshot();
    vm.sync({ ...gone, targets: [gone.targets[0]!, { ...gone.targets[1]!, scripts: old.targets[1]!.scripts }] });
    expect(vm.actors[1]).toMatchObject(was);
    step(1);
  });
  it('a deleted block takes all its runs with it', () => {
    const { vm, sprite, step } = run(flag('move(10)\nturn_right(30)'));
    vm.startScript(sprite.def.id, sprite.def.scripts[0]!.blocks);
    step(3);
    expect(sprite.direction).toBe(150);
    const now = vm.snapshot();
    const scripts = now.targets[1]!.scripts.map((s) => ({ ...s, blocks: s.blocks.slice(0, 2) }));
    vm.sync({ ...now, targets: [now.targets[0]!, { ...now.targets[1]!, scripts }] });
    expect(sprite.direction).toBe(90);
  });
  it('and undo brings back what a deleted block did', () => {
    const { vm, sprite } = run(flag('set_x(10)\nhide()'));
    const before = vm.snapshot();
    const without = (n: number) => ({
      ...before,
      targets: before.targets.map((t, i) =>
        i ? { ...t, scripts: t.scripts.map((s) => ({ ...s, blocks: s.blocks.slice(0, n) })) } : t,
      ),
    });
    vm.sync(without(1));
    expect([sprite.x, sprite.visible]).toEqual([0, true]);
    vm.sync({
      ...vm.snapshot(),
      targets: vm.snapshot().targets.map((t, i) => ({ ...t, scripts: before.targets[i]!.scripts })),
    });
    expect([sprite.x, sprite.visible]).toEqual([10, false]);
    // Taken out of the script, but still lying around.
    const now = vm.snapshot();
    vm.sync({
      ...now,
      targets: now.targets.map((t, i) => {
        const [s] = t.scripts;
        return i && s
          ? {
              ...t,
              scripts: [
                { ...s, blocks: s.blocks.slice(0, 2) },
                { ...s, y: 300, blocks: s.blocks.slice(2) },
              ],
            }
          : t;
      }),
    });
    expect([sprite.x, sprite.visible]).toEqual([10, true]);
  });
  it('for variables and effects', () => {
    const { sprite, get } = edit(
      'global a\na = 1\nset_effect("ghost", 10)',
      'global a\na = 7\nset_effect("ghost", 60)',
    );
    expect([get('a'), sprite.effects.ghost]).toEqual(['7', 60]);
  });
  it('leaves alone what has been moved since', () => {
    const { vm, sprite, to } = edit('set_x(10)', 'set_x(20)');
    const project = vm.snapshot();
    vm.sync({ ...project, targets: project.targets.map((t, i) => (i ? { ...t, x: 99 } : t)) });
    to('set_x(30)');
    expect(sprite.x).toBe(99);
  });
  it('in the middle of blocks that take time', () => {
    const a = edit('say_for("a", 100)', 'say_for("b", 100)', 3);
    a.step(1);
    expect(a.sprite.bubble?.text).toBe('b');
    a.to('say_for("b", 0)');
    a.step(2);
    expect(a.vm.running).toBe(false);
    const g = edit('glide_to_xy(1, 100, 0)', 'glide_to_xy(1, 0, 100)', 16);
    g.step(20);
    expect([g.sprite.x, g.sprite.y]).toEqual([0, 100]);
    const w = edit('wait(100)\nset_x(5)', 'wait(0)\nset_x(5)', 3);
    w.step(2);
    expect(w.sprite.x).toBe(5);
  });
  it('through the inputs of a custom block', () => {
    const code = (word: string) =>
      `def shout(word):\n    show_text(word, 0, 0, "Arial", "bold", 40, "#ff0000", "center", "no effect")\n\n${flag(`shout("${word}")`)}`;
    expect(edit(code('one'), code('two')).sprite.text?.text).toBe('two');
  });
});
