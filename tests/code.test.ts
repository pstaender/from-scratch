import { describe, expect, it } from 'vitest';
import { SPECS, PROC_CALL, PROC_DEF } from '../src/blocks/spec';
import { compile, printTarget, type Lang } from '../src/code';
import { newProject } from '../src/model/factory';
import { uid, walk, type BlockNode, type Project, type Target } from '../src/model/types';

const setup = (): { project: Project; sprite: Target } => {
  const project = newProject();
  const sprite = project.targets[1]!;
  sprite.variables.push({ id: 'v1', name: 'my score!', value: 0 });
  sprite.lists.push({ id: 'l1', name: 'items', value: [] });
  return { project, sprite };
};
const load = (src: string, lang: Lang, ctx = setup()) => {
  const r = compile(src, ctx.project, ctx.sprite, lang);
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.message} @${e.from}`).join('; '));
  Object.assign(ctx.sprite, r.patch);
  return ctx;
};
const print = (c: { project: Project; sprite: Target }, lang: Lang) => printTarget(c.project, c.sprite, lang).code;
const shape = (t: Target) =>
  JSON.stringify(
    t.scripts.map((s) => s.blocks),
    (k, v: unknown) =>
      k === 'id' || (k === 'inputs' && !Object.keys(v as object).length)
        ? undefined
        : v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
          : v,
  );
const errors = (src: string, lang: Lang = 'js', ctx = setup()): string[] => {
  const r = compile(src, ctx.project, ctx.sprite, lang);
  return r.ok ? [] : r.errors.map((e) => e.message);
};

const JS = `// A note on its own

// Start here
// second line
whenFlagClicked(() => {
  goToXY(0, -20);
  my_score = 0;
  // Loop
  for (let i = 0; i < 10; i++) {
    move(10);
    if (touching("edge") && !(my_score > 5)) {
      my_score += 1;
    } else if (my_score == 3) {
      say(join("Score: ", my_score));
    } else {
      items.push("a b");
    }
  }
  while (!mouseDown()) {
    turnRight((my_score + 1) * 2 - (3 - 1));
  }
  while (keyPressed("a")) {
  }
  jump(10, true);
  while (true) {
    wait(0.5);
  }
});

function jump(height, fast = false) {
  "no screen refresh";
  if (fast) {
    changeY(height);
  }
}

move(10);
turnLeft(15);

pickRandom(1, 10) + sqrt(9);
`;

describe('round trips', () => {
  it('prints JavaScript exactly as written', () => expect(print(load(JS, 'js'), 'js')).toBe(JS));

  it('goes JS → blocks → Python → blocks unchanged', () => {
    const a = load(JS, 'js');
    const before = shape(a.sprite);
    const py = print(a, 'py');
    expect(py).toContain('@when_flag_clicked\ndef on_flag_clicked():');
    expect(py).toContain('# Start here\n# second line\n@when');
    load(py, 'py', a);
    expect(shape(a.sprite)).toBe(before);
    expect(print(a, 'py')).toBe(py);
    expect(print(a, 'js')).toBe(JS);
  });

  it('keeps every block in the vocabulary, in both languages, for sprite and stage', () => {
    for (const lang of ['js', 'py'] as const)
      for (const stage of [false, true]) {
        const { project, sprite } = setup();
        const target = stage ? project.targets[0]! : sprite;
        if (stage)
          (target.lists.push({ id: 'l1', name: 'items', value: [] }),
            target.variables.push({ id: 'v1', name: 'score', value: 0 }));
        for (const spec of SPECS) {
          if (spec.only && spec.only !== (stage ? 'stage' : 'sprite')) continue;
          const b: BlockNode = { id: uid(), op: spec.op };
          for (const [name, arg] of Object.entries(spec.args)) {
            if (arg.kind === 'stack') (b.stacks ??= {})[name] = [];
            else if (arg.kind === 'var') (b.fields ??= {})[name] = 'v1';
            else if (arg.kind === 'list') (b.fields ??= {})[name] = 'l1';
            else if (arg.kind === 'field') (b.fields ??= {})[name] = arg.def;
            else (b.inputs ??= {})[name] = arg.kind === 'bool' ? null : arg.def || '7';
          }
          target.scripts = [{ x: 0, y: 0, blocks: [b] }];
          const before = shape(target);
          const code = printTarget(project, target, lang).code;
          const r = compile(code, project, target, lang);
          if (!r.ok) throw new Error(`${spec.op}: ${code} ${r.errors[0]!.message}`);
          target.scripts = r.patch.scripts;
          expect(shape(target), `${spec.op} ${lang}: ${code}`).toBe(before);
        }
      }
  });

  it('survives awkward names and nested operators', () => {
    const c = setup();
    c.sprite.variables.push(
      { id: 'v2', name: 'move', value: 0 },
      { id: 'v3', name: '2 fast', value: 0 },
      { id: 'v4', name: 'möhre', value: 0 },
    );
    c.sprite.procs.push({
      id: 'p',
      warp: false,
      parts: [
        { kind: 'label', text: 'hop' },
        { kind: 'arg', id: 'a', name: 'how high', type: 'string' },
        { kind: 'label', text: 'times' },
      ],
    });
    const read = (id: string): BlockNode => ({ id: uid(), op: 'data_variable', fields: { VARIABLE: id } });
    const bin = (op: string, A: BlockNode | string, B: BlockNode | string): BlockNode => ({
      id: uid(),
      op,
      inputs: { A, B },
    });
    c.sprite.scripts = [
      {
        x: 0,
        y: 0,
        blocks: [
          { id: uid(), op: PROC_DEF, fields: { PROC: 'p' } },
          {
            id: uid(),
            op: 'motion_move',
            inputs: { STEPS: { id: uid(), op: 'argument_string', fields: { NAME: 'how high' } } },
          },
        ],
      },
      {
        x: 0,
        y: 200,
        blocks: [
          {
            id: uid(),
            op: PROC_CALL,
            fields: { PROC: 'p' },
            inputs: {
              a: bin(
                'operator_subtract',
                read('v2'),
                bin('operator_subtract', read('v3'), bin('operator_mod', read('v4'), '-3')),
              ),
            },
          },
        ],
      },
      {
        x: 0,
        y: 400,
        blocks: [
          bin(
            'operator_equals',
            bin('operator_lt', '1', '2'),
            bin(
              'operator_and',
              bin('operator_or', bin('operator_gt', '1', '2'), bin('operator_gt', '1', '2')),
              bin('operator_gt', '1', '2'),
            ),
          ),
        ],
      },
    ];
    const before = shape(c.sprite);
    for (const lang of ['js', 'py'] as const) {
      load(print(c, lang), lang, c);
      expect(shape(c.sprite)).toBe(before);
      expect(c.sprite.procs[0]!.parts).toEqual([
        { kind: 'label', text: 'hop' },
        { kind: 'arg', id: 'a', name: 'how high', type: 'string' },
        { kind: 'label', text: 'times' },
      ]);
    }
  });
});

describe('comments', () => {
  it('keeps every kind of line break inside the comment', () => {
    const c = load('show();', 'js');
    c.sprite.scripts[0]!.blocks[0]!.comment = 'a\rb\u2028c\r\nd';
    for (const lang of ['js', 'py'] as const) {
      load(print(c, lang), lang, c);
      expect(c.sprite.scripts[0]!.blocks[0]!.comment).toBe('a\nb\nc\nd');
    }
  });
  it('moves trailing and inline JavaScript comments above the statement', () => {
    const c = load(
      `whenFlagClicked(() => { // go\n  move(10); // step\n  /* block\n   * two */\n  show();\n  say(/* what */ "x");\n  hide();\n  // last\n});\n`,
      'js',
    );
    expect(print(c, 'js')).toBe(
      `// go\nwhenFlagClicked(() => {\n  // step\n  move(10);\n  // block\n  // two\n  show();\n  // what\n  say("x");\n  // last\n  hide();\n});\n`,
    );
  });
  it('does the same in Python, including docstrings', () => {
    const c = load(
      `@when_flag_clicked\ndef go():\n    """Doc"""\n    move(10)  # step\n    if mouse_down():\n        show()\n        # inner end\n    # before hide\n    hide()\n`,
      'py',
    );
    expect(print(c, 'py')).toBe(
      `# Doc\n@when_flag_clicked\ndef on_flag_clicked():\n    # step\n    move(10)\n    if mouse_down():\n        # inner end\n        show()\n    # before hide\n    hide()\n`,
    );
  });
  it('hoists comments on nested reporters', () => {
    const c = load('say(answer());', 'js');
    walk(c.sprite.scripts[0]!.blocks, (b) => {
      if (b.op === 'sensing_answer') b.comment = 'inner';
    });
    expect(print(c, 'js')).toBe('// inner\nsay(answer());\n');
  });
});

describe('everyday code', () => {
  it('tells adding from joining', () => {
    const op = (src: string) => load(`x = ${src};`, 'js').sprite.scripts[0]!.blocks[0]!.inputs!.VALUE;
    expect(op('"a" + 1')).toMatchObject({ op: 'operator_join' });
    expect(op('join(1, 2) + 1')).toMatchObject({ op: 'operator_join' });
    expect(op('letterOf(1, 23) + 1')).toMatchObject({ op: 'operator_add' });
    for (const src of ['x = Number(join(1, 2)) + 1;\n', 'x += Number(join(1, 2));\n'])
      expect(print(load(src, 'js'), 'js')).toBe(src);
  });
  it('turns loop variables that are read into real variables', () => {
    const c = load('for i in range(3):\n    say(i)\n', 'py');
    expect(print(c, 'py')).toBe('i = 0\nfor _ in range(3):\n    say(i)\n    i += 1\n');
    expect(c.sprite.variables.map((v) => v.name)).toContain('i');
  });
  it('understands ranges with steps, C-style loops, <=, templates and indexes', () => {
    expect(print(load('for k in range(10, 0, -2):\n    say(f"n {k}!")\n', 'py'), 'py')).toBe(
      'k = 10\nwhile k > 0:\n    say(join("n ", join(k, "!")))\n    k += -2\n',
    );
    expect(print(load('for (let k = 1; k <= 5; k++) say(items[k]);', 'js'), 'js')).toBe(
      'k = 1;\nwhile (!(k > 5)) {\n  say(items.item(k + 1));\n  k += 1;\n}\n',
    );
  });
  it('creates lists', () => {
    const c = load('nums = [1, 2]\nsay(len(nums))\n', 'py');
    expect(print(c, 'py')).toBe('nums.clear()\nnums.append(1)\nnums.append(2)\nsay(len(nums))\n');
  });
});

describe('errors', () => {
  it.each([
    ['fly(3);', 'no block called "fly"'],
    ['Move(3);', 'Did you mean "move"'],
    ['move();', 'needs 1 input'],
    ['say(nope);', 'does not exist yet'],
    ['if (3) { show(); }', 'condition is needed'],
    ['whenFlagClicked(() => { while (true) {} show(); });', 'can never run'],
    ['setRotationStyle("sideways");', 'not a choice'],
    ['whenFlagClicked(() => { break; });', 'Unsyntactic break'],
    ['move(;', 'Unexpected token'],
  ])('%s', (src, message) => expect(errors(src).join()).toContain(message));
  it('reports several at once and rejects sprite blocks on the stage', () => {
    expect(errors('fly(1);\nsay(nope);')).toHaveLength(2);
    const c = setup();
    expect(errors('move(10)\n', 'py', { project: c.project, sprite: c.project.targets[0]! })[0]).toContain(
      'only works in sprites',
    );
  });
  it('reports Python problems', () => {
    expect(errors('if mouse_down():\nshow()\n', 'py')[0]).toContain('indented block');
    expect(errors('say("x)\n', 'py')[0]).toContain('closing quote');
    expect(errors('x = 1 if mouse_down() else 2\n', 'py')[0]).toContain('if / else');
  });
});
