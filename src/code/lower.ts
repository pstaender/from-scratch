import { closedMenu } from '../blocks/menus';
import {
  PROC_ARG,
  PROC_ARG_BOOL,
  PROC_CALL,
  PROC_DEF,
  SPECS,
  isBooleanOp,
  isCapNode,
  type Arg,
  type BlockSpec,
} from '../blocks/spec';
import {
  isBlock,
  uid,
  type BlockNode,
  type ListVar,
  type ProcDef,
  type ProcPart,
  type Project,
  type Target,
  type Value,
  type Variable,
} from '../model/types';
import { MATH_FUNCTIONS, buildScope, codeName, paramIdents, reserved, toIdent, type Scope } from './names';
import { CodeError, isPlainNumber, type Expr, type Lang, type Program, type Range, type Stmt } from './syntax';

export interface Lowered {
  scripts: BlockNode[][];
  notes: string[];
  /** The target's data with anything the code introduced added. */
  variables: Variable[];
  lists: ListVar[];
  procs: ProcDef[];
  errors: CodeError[];
}

const SPEC_BY_NAME: Record<Lang, Map<string, BlockSpec>> = { js: new Map(), py: new Map() };
for (const spec of SPECS)
  if (spec.code) for (const lang of ['js', 'py'] as const) SPEC_BY_NAME[lang].set(codeName(spec.code, lang), spec);

/** Everyday spellings that mean the same as one of our functions (JavaScript-style names). */
const ALIASES: Record<string, string> = {
  'Math.abs': 'abs',
  'Math.floor': 'floor',
  'Math.ceil': 'ceiling',
  'Math.sqrt': 'sqrt',
  'Math.exp': 'exp',
  'Math.log': 'ln',
  'Math.log10': 'log',
  'Math.round': 'round',
  'console.log': 'say',
  'math.fabs': 'abs',
  'math.floor': 'floor',
  'math.ceil': 'ceiling',
  'math.sqrt': 'sqrt',
  'math.exp': 'exp',
  'math.log': 'ln',
  'math.log10': 'log',
  'random.randint': 'pick_random',
  'time.sleep': 'wait',
  print: 'say',
};
const PASS_THROUGH = new Set(['String', 'Number', 'str', 'float']);

/** Does `+` join here instead of adding? `Number(…)` / `float(…)` ask for adding. */
const isText = (e: Expr, v: Value): boolean =>
  e.t === 'str' ||
  e.t === 'concat' ||
  (isBlock(v) && v.op === 'operator_join' && !(e.t === 'call' && (e.fn === 'Number' || e.fn === 'float')));
const node = (op: string, extra: Partial<BlockNode> = {}): BlockNode => ({ id: uid(), op, ...extra });

class Lowerer {
  readonly errors: CodeError[] = [];
  readonly variables: Variable[];
  readonly lists: ListVar[];
  readonly procs: ProcDef[];
  private readonly scope: Scope;
  private readonly fnProcs = new Map<Stmt, ProcDef>();
  private params = new Map<string, { name: string; bool: boolean }>();

  constructor(
    project: Project,
    private readonly target: Target,
    private readonly lang: Lang,
  ) {
    this.scope = buildScope(project, target, lang);
    this.variables = [...target.variables];
    this.lists = [...target.lists];
    this.procs = [...target.procs];
  }

  private fail(message: string, r: Range): never {
    throw new CodeError(message, r.from, r.to);
  }
  private attempt(run: () => void): void {
    try {
      run();
    } catch (e) {
      if (!(e instanceof CodeError)) throw e;
      this.errors.push(e);
    }
  }

  run(program: Program): BlockNode[][] {
    for (const s of program.body) if (s.t === 'func') this.attempt(() => this.declareProc(s));
    this.collectNames(program.body, new Set());
    const scripts: BlockNode[][] = [];
    let open: BlockNode[] | null = null;
    for (const s of program.body)
      this.attempt(() => {
        if (s.t === 'hat' || s.t === 'func') {
          scripts.push(s.t === 'hat' ? this.hat(s) : this.define(s));
          open = null;
          return;
        }
        if (s.t === 'pass') return;
        const loose = s.t === 'expr' ? this.looseReporter(s.e) : null;
        if (loose) {
          if (s.comment) loose.comment = s.comment;
          scripts.push([loose]);
          open = null;
          return;
        }
        const blocks = this.stmt(s);
        const last = open?.at(-1);
        if (open && !s.gap && last && !isCapNode(last.op, last.fields)) open.push(...blocks);
        else scripts.push((open = blocks));
      });
    return scripts.filter((s) => s.length);
  }

  /** Names assigned anywhere become variables, so order in the file does not matter. */
  private collectNames(list: Stmt[], params: ReadonlySet<string>): void {
    const add = (name: string, r: Range, isList: boolean): void => {
      if (params.has(name))
        return this.attempt(() => this.fail(`"${name}" is an input of this block and cannot be changed.`, r));
      if (this.scope.data.has(name)) return;
      if (this.scope.procs.has(name) || reserved(this.lang).has(name))
        return this.attempt(() => this.fail(`"${name}" is already the name of a block. Pick another name.`, r));
      const id = uid();
      if (isList) this.lists.push({ id, name, value: [] });
      else this.variables.push({ id, name, value: 0 });
      this.scope.data.set(name, { id, kind: isList ? 'list' : 'var' });
      this.scope.dataIdent.set(id, name);
    };
    for (const s of list) {
      switch (s.t) {
        case 'assign':
          add(s.name, s, s.value.t === 'list');
          break;
        case 'if':
          this.collectNames(s.then, params);
          if (s.else) this.collectNames(s.else, params);
          break;
        case 'count':
          if (!this.isPlainRepeat(s)) add(s.name, s, false);
          this.collectNames(s.body, params);
          break;
        case 'for':
          this.collectNames([...s.init, ...s.update, ...s.body], params);
          break;
        case 'while':
        case 'hat':
          this.collectNames(s.body, params);
          break;
        case 'func':
          this.collectNames(s.body, new Set(s.params.map((p) => p.name)));
          break;
        default:
      }
    }
  }

  private declareProc(s: Stmt & { t: 'func' }): void {
    if (this.lang === 'js' ? SPEC_BY_NAME.js.has(s.name) : reserved('py').has(s.name))
      this.fail(`"${s.name}" is already the name of a block. Pick another name.`, s);
    if (this.scope.data.has(s.name)) this.fail(`"${s.name}" is already the name of a variable.`, s);
    const known = this.scope.procs.get(s.name);
    if (known && [...this.fnProcs.values()].some((p) => p.id === known.id))
      this.fail(`"${s.name}" is defined twice.`, s);
    const oldArgs = known?.parts.filter((p) => p.kind === 'arg') ?? [];
    const oldIdents = known ? paramIdents(known, this.scope) : [];
    const args = s.params.map((p, i) => ({
      kind: 'arg' as const,
      id: oldArgs[i]?.id ?? uid(),
      name: oldIdents[i] === p.name ? oldArgs[i]!.name : p.name,
      type: p.bool ? ('boolean' as const) : ('string' as const),
    }));
    let parts: ProcPart[];
    if (known && oldArgs.length === args.length) {
      let i = 0;
      parts = known.parts.map((p) => (p.kind === 'arg' ? args[i++]! : p));
    } else {
      const spaced = s.name.replaceAll('_', ' ');
      const text = toIdent(spaced) === s.name ? spaced : s.name;
      parts = [{ kind: 'label', text }, ...args];
    }
    const proc: ProcDef = { id: known?.id ?? uid(), parts, warp: s.warp };
    const index = this.procs.findIndex((p) => p.id === proc.id);
    if (index < 0) this.procs.push(proc);
    else this.procs[index] = proc;
    this.scope.procs.set(s.name, proc);
    this.scope.procIdent.set(proc.id, s.name);
    this.fnProcs.set(s, proc);
  }

  private define(s: Stmt & { t: 'func' }): BlockNode[] {
    const proc = this.fnProcs.get(s);
    if (!proc) return [];
    const args = proc.parts.filter((p) => p.kind === 'arg');
    this.params = new Map(s.params.map((p, i) => [p.name, { name: args[i]!.name, bool: p.bool }]));
    const hat = node(PROC_DEF, { fields: { PROC: proc.id }, ...(s.comment ? { comment: s.comment } : {}) });
    const body = this.body(s.body);
    this.params = new Map();
    return [hat, ...body];
  }

  private hat(s: Stmt & { t: 'hat' }): BlockNode[] {
    const spec = SPEC_BY_NAME[this.lang].get(s.fn);
    if (spec?.shape !== 'hat') this.fail(`"${s.fn}" is not an event block.`, s);
    const hat = this.fromSpec(spec, s.args, s);
    if (s.comment) hat.comment = s.comment;
    return [hat, ...this.body(s.body)];
  }

  private body(list: Stmt[]): BlockNode[] {
    const out: BlockNode[] = [];
    let carried: string | undefined;
    for (const s of list) {
      if (s.t === 'pass') {
        if (s.comment) carried = carried === undefined ? s.comment : `${carried}\n${s.comment}`;
        continue;
      }
      this.attempt(() => {
        const last = out.at(-1);
        if (last && isCapNode(last.op, last.fields))
          this.fail('This can never run: nothing can follow the block above it.', s);
        const made = this.stmt(s);
        if (carried !== undefined && made[0]) {
          made[0].comment = made[0].comment ? `${carried}\n${made[0].comment}` : carried;
          carried = undefined;
        }
        out.push(...made);
      });
    }
    const last = out.at(-1);
    if (carried !== undefined && last) last.comment = last.comment ? `${last.comment}\n${carried}` : carried;
    return out;
  }

  private stmt(s: Stmt): BlockNode[] {
    const made = this.stmtBlocks(s);
    if (s.comment !== undefined && made[0]) made[0].comment = s.comment;
    return made;
  }

  private stmtBlocks(s: Stmt): BlockNode[] {
    switch (s.t) {
      case 'expr':
        return [this.command(s.e)];
      case 'assign':
        return this.assign(s);
      case 'setIndex': {
        const LIST = this.listId(s.obj);
        return [
          node('data_replace', {
            fields: { LIST },
            inputs: { INDEX: this.fromZero(s.index), ITEM: this.value(s.value) },
          }),
        ];
      }
      case 'if':
        return [
          node(s.else ? 'control_ifelse' : 'control_if', {
            inputs: { CONDITION: this.cond(s.test) },
            stacks: { SUBSTACK: this.body(s.then), ...(s.else ? { SUBSTACK2: this.body(s.else) } : {}) },
          }),
        ];
      case 'while':
        return [this.loop(s.test, s.body, [])];
      case 'for':
        return [...s.init.flatMap((x) => this.stmt(x)), this.loop(s.test, s.body, s.update)];
      case 'count':
        return this.count(s);
      case 'return':
        return [node('control_stop', { fields: { WHAT: 'this script' } })];
      case 'func':
      case 'hat':
        return this.fail('Events and functions must be at the top level, not inside another block.', s);
      case 'pass':
        return [];
    }
  }

  private loop(test: Expr, body: Stmt[], update: Stmt[]): BlockNode {
    const inner = [...this.body(body), ...update.flatMap((x) => this.stmt(x))];
    if (test.t === 'bool' && test.v) return node('control_forever', { stacks: { SUBSTACK: inner } });
    const until = test.t === 'not' ? this.cond(test.a) : node('operator_not', { inputs: { A: this.cond(test) } });
    return node('control_repeatuntil', { inputs: { CONDITION: until }, stacks: { SUBSTACK: inner } });
  }

  private isPlainRepeat(s: Stmt & { t: 'count' }): boolean {
    return !s.step && !usesName(s.body, s.name);
  }

  private count(s: Stmt & { t: 'count' }): BlockNode[] {
    const body = () => this.body(s.body);
    const from = s.start && !(s.start.t === 'num' && s.start.v === '0') ? s.start : null;
    const times = (): Value =>
      from ? node('operator_subtract', { inputs: { A: this.value(s.end), B: this.value(from) } }) : this.value(s.end);
    if (this.isPlainRepeat(s))
      return [node('control_repeat', { inputs: { TIMES: times() }, stacks: { SUBSTACK: body() } })];

    // The loop variable is read, so it has to become a real variable.
    const VARIABLE = this.scope.data.get(s.name)!.id;
    const read = () => node('data_variable', { fields: { VARIABLE } });
    const set = node('data_set', { fields: { VARIABLE }, inputs: { VALUE: from ? this.value(from) : '0' } });
    const step = s.step ? this.value(s.step) : '1';
    const change = node('data_change', { fields: { VARIABLE }, inputs: { VALUE: step } });
    const SUBSTACK = [...body(), change];
    if (step === '1') return [set, node('control_repeat', { inputs: { TIMES: times() }, stacks: { SUBSTACK } })];
    if (typeof step !== 'string') this.fail('The step of a range must be a plain number.', s.step!);
    const more = node(Number(step) < 0 ? 'operator_gt' : 'operator_lt', {
      inputs: { A: read(), B: this.value(s.end) },
    });
    return [
      set,
      node('control_repeatuntil', {
        inputs: { CONDITION: node('operator_not', { inputs: { A: more } }) },
        stacks: { SUBSTACK },
      }),
    ];
  }

  private assign(s: Stmt & { t: 'assign' }): BlockNode[] {
    const data = this.scope.data.get(s.name);
    if (!data) return [];
    if (data.kind === 'list') {
      if (s.value.t !== 'list' || s.op !== '=')
        this.fail(`"${s.name}" is a list. Use ${s.name}.${this.lang === 'js' ? 'push' : 'append'}(…) to add to it.`, s);
      const fields = { LIST: data.id };
      return [
        node('data_deleteall', { fields: { ...fields } }),
        ...s.value.items.map((e) => node('data_add', { fields: { ...fields }, inputs: { ITEM: this.value(e) } })),
      ];
    }
    if (s.value.t === 'list') this.fail(`"${s.name}" is a variable, so it cannot hold a list.`, s.value);
    const fields = { VARIABLE: data.id };
    const VALUE = this.value(s.value);
    if (s.op === '=') return [node('data_set', { fields, inputs: { VALUE } })];
    const text = isText(s.value, VALUE);
    const read = node('data_variable', { fields: { ...fields } });
    if (s.op === '+=')
      return [
        text
          ? node('data_set', { fields, inputs: { VALUE: node('operator_join', { inputs: { A: read, B: VALUE } }) } })
          : node('data_change', { fields, inputs: { VALUE } }),
      ];
    if (s.op === '-=')
      return [
        node('data_change', {
          fields,
          inputs: {
            VALUE:
              typeof VALUE === 'string' && isPlainNumber(VALUE)
                ? negate(VALUE)
                : node('operator_subtract', { inputs: { A: '0', B: VALUE } }),
          },
        }),
      ];
    const op = { '*=': 'operator_multiply', '/=': 'operator_divide', '%=': 'operator_mod' }[s.op];
    return [node('data_set', { fields, inputs: { VALUE: node(op, { inputs: { A: read, B: VALUE } }) } })];
  }

  /** An expression used as a statement: must be a command block. */
  private command(e: Expr): BlockNode {
    if (e.t === 'method') return this.listCommand(e);
    if (e.t !== 'call') this.fail('This value is not used by anything. Put it inside a block such as say(…).', e);
    const proc = this.scope.procs.get(e.fn);
    if (proc) {
      const args = proc.parts.filter((p) => p.kind === 'arg');
      if (args.length !== e.args.length)
        this.fail(`${e.fn}() needs ${args.length} input${args.length === 1 ? '' : 's'}, but got ${e.args.length}.`, e);
      const inputs = Object.fromEntries(
        args.map((a, i) => [a.id, a.type === 'boolean' ? this.cond(e.args[i]!) : this.value(e.args[i]!)]),
      );
      return node(PROC_CALL, { fields: { PROC: proc.id }, inputs });
    }
    const spec = this.spec(e);
    if (spec.shape === 'hat')
      this.fail(
        this.lang === 'js'
          ? `Write it as ${e.fn}(() => { … }).`
          : `Write it as a decorator: @${e.fn} above a function.`,
        e,
      );
    if (spec.shape === 'reporter' || spec.shape === 'boolean')
      this.fail('This value is not used by anything. Put it inside a block such as say(…).', e);
    return this.fromSpec(spec, e.args, e);
  }

  /** A reporter lying on its own in the code area. */
  private looseReporter(e: Expr): BlockNode | null {
    if (e.t === 'call') {
      const fn = ALIASES[e.fn] ?? e.fn;
      const shape = SPEC_BY_NAME[this.lang].get(fn)?.shape;
      if (shape !== 'reporter' && shape !== 'boolean' && fn !== 'len' && !(fn in MATH_FUNCTIONS)) return null;
    }
    if (e.t === 'method' && !['item', 'itemNumber', 'item_number', 'includes'].includes(e.name)) return null;
    const boolish = e.t === 'not' || (e.t === 'bin' && !'+-*///%'.includes(e.op)) || e.t === 'bool';
    const v = boolish ? this.cond(e) : this.value(e);
    if (!isBlock(v)) this.fail('A plain value on its own has no matching block.', e);
    return v;
  }

  private spec(e: Expr & { t: 'call' }): BlockSpec {
    const name = ALIASES[e.fn] ?? e.fn;
    const spec = SPEC_BY_NAME[this.lang].get(name);
    if (spec) return spec;
    const near = [...SPEC_BY_NAME[this.lang].keys(), ...this.scope.procs.keys()].find(
      (k) => k.toLowerCase().replaceAll('_', '') === e.fn.toLowerCase().replaceAll('_', ''),
    );
    return this.fail(`There is no block called "${e.fn}".${near ? ` Did you mean "${near}"?` : ''}`, e);
  }

  private fromSpec(spec: BlockSpec, args: Expr[], r: Range): BlockNode {
    if (spec.only && spec.only !== (this.target.isStage ? 'stage' : 'sprite'))
      this.fail(
        spec.only === 'sprite'
          ? 'The stage cannot use this block; it only works in sprites.'
          : 'Only the stage can use this block.',
        r,
      );
    const slots = Object.entries(spec.args).filter(([, a]) => a.kind !== 'stack');
    if (slots.length !== args.length)
      this.fail(
        `${codeName(spec.code, this.lang)}() needs ${slots.length} input${slots.length === 1 ? '' : 's'}, but got ${args.length}.`,
        r,
      );
    const out = node(spec.op);
    slots.forEach(([name, arg], i) => {
      const e = args[i]!;
      const field = this.field(arg, e);
      if (field !== null) (out.fields ??= {})[name] = field;
      else (out.inputs ??= {})[name] = arg.kind === 'bool' ? this.cond(e) : this.value(e);
    });
    return out;
  }

  private field(arg: Arg, e: Expr): string | null {
    if (arg.kind === 'var' || arg.kind === 'list') {
      const data = e.t === 'name' ? this.scope.data.get(e.v) : undefined;
      if (data?.kind !== arg.kind)
        this.fail(`Expected the name of a ${arg.kind === 'var' ? 'variable' : 'list'} here.`, e);
      return data.id;
    }
    if (arg.kind !== 'field') return null;
    if (e.t !== 'str' && e.t !== 'num') this.fail('This is a dropdown, so it needs plain text in quotes.', e);
    const allowed = closedMenu(arg.menu);
    if (allowed && !allowed.includes(e.v)) {
      const shown =
        allowed.length > 14
          ? `${allowed
              .slice(0, 7)
              .map((x) => `"${x}"`)
              .join(', ')}, a–z or 0–9`
          : allowed.map((x) => `"${x}"`).join(', ');
      this.fail(`"${e.v}" is not a choice here. Use ${shown}.`, e);
    }
    return e.v;
  }

  private listId(e: Expr): string {
    const data = e.t === 'name' ? this.scope.data.get(e.v) : undefined;
    if (data?.kind !== 'list') this.fail('Expected the name of a list here.', e);
    return data.id;
  }
  private isList(e: Expr): boolean {
    return e.t === 'name' && !this.params.has(e.v) && this.scope.data.get(e.v)?.kind === 'list';
  }
  /** `list[0]` counts from 0, list blocks count from 1. */
  private fromZero(e: Expr): Value {
    if (e.t === 'neg') this.fail('Counting from the end of a list has no matching block.', e);
    const v = this.value(e);
    if (typeof v === 'string' && isPlainNumber(v)) return String(Number(v) + 1);
    return node('operator_add', { inputs: { A: v, B: '1' } });
  }

  private listCommand(e: Expr & { t: 'method' }): BlockNode {
    const LIST = this.listId(e.obj);
    const table: Record<string, [string, string[]]> = {
      push: ['data_add', ['ITEM']],
      append: ['data_add', ['ITEM']],
      clear: ['data_deleteall', []],
      deleteItem: ['data_delete', ['INDEX']],
      delete_item: ['data_delete', ['INDEX']],
      insertItem: ['data_insert', ['INDEX', 'ITEM']],
      insert_item: ['data_insert', ['INDEX', 'ITEM']],
      replaceItem: ['data_replace', ['INDEX', 'ITEM']],
      replace_item: ['data_replace', ['INDEX', 'ITEM']],
    };
    const hit = Object.hasOwn(table, e.name) ? table[e.name] : undefined;
    if (!hit) this.fail(`Lists have no "${e.name}" command here.`, e);
    if (hit[1].length !== e.args.length)
      this.fail(
        `${e.name}() needs ${hit[1].length} input${hit[1].length === 1 ? '' : 's'}, but got ${e.args.length}.`,
        e,
      );
    return node(hit[0], {
      fields: { LIST },
      inputs: Object.fromEntries(hit[1].map((n, i) => [n, this.value(e.args[i]!)])),
    });
  }

  private cond(e: Expr): Value {
    if (e.t === 'bool') return e.v ? node('operator_not', { inputs: { A: null } }) : null;
    const v = this.value(e);
    if (!isBlock(v) || !isBooleanOp(v.op)) this.fail('A yes/no condition is needed here, for example x == 1.', e);
    return v;
  }

  private value(e: Expr): Value {
    switch (e.t) {
      case 'num':
      case 'str':
        return e.v;
      case 'bool':
        return String(e.v);
      case 'neg': {
        const v = this.value(e.a);
        return typeof v === 'string' && isPlainNumber(v)
          ? negate(v)
          : node('operator_subtract', { inputs: { A: '0', B: v } });
      }
      case 'not':
        return node('operator_not', { inputs: { A: this.cond(e.a) } });
      case 'concat': {
        const parts = e.parts.map((p) => this.value(p));
        if (!parts.length) return '';
        if (parts.length === 1)
          return isBlock(parts[0]) ? node('operator_join', { inputs: { A: parts[0], B: '' } }) : parts[0]!;
        return parts.reduceRight((B, A) => node('operator_join', { inputs: { A, B } }));
      }
      case 'list':
        return this.fail('A list can only be assigned to a name, for example items = [1, 2].', e);
      case 'name': {
        const param = this.params.get(e.v);
        if (param) return node(param.bool ? PROC_ARG_BOOL : PROC_ARG, { fields: { NAME: param.name } });
        const data = this.scope.data.get(e.v);
        if (!data)
          return this.fail(`"${e.v}" does not exist yet. Create it with ${e.v} = 0, or put quotes around text.`, e);
        return data.kind === 'var'
          ? node('data_variable', { fields: { VARIABLE: data.id } })
          : node('data_list', { fields: { LIST: data.id } });
      }
      case 'index':
        return node('data_item', { fields: { LIST: this.listId(e.obj) }, inputs: { INDEX: this.fromZero(e.index) } });
      case 'prop':
        if (e.name !== 'length') return this.fail(`There is no block for ".${e.name}".`, e);
        return this.length(e.obj);
      case 'method':
        return this.listReporter(e);
      case 'bin':
        return this.binary(e);
      case 'call':
        return this.callValue(e);
    }
  }

  private length(e: Expr): BlockNode {
    return this.isList(e)
      ? node('data_length', { fields: { LIST: this.listId(e) } })
      : node('operator_length', { inputs: { STRING: this.value(e) } });
  }
  private contains(whole: Expr, part: Expr): BlockNode {
    return this.isList(whole)
      ? node('data_contains', { fields: { LIST: this.listId(whole) }, inputs: { ITEM: this.value(part) } })
      : node('operator_contains', { inputs: { STRING: this.value(whole), PART: this.value(part) } });
  }

  private listReporter(e: Expr & { t: 'method' }): BlockNode {
    const [arg, extra] = e.args;
    if (arg && !extra) {
      if (e.name === 'includes') return this.contains(e.obj, arg);
      if (e.name === 'item')
        return node('data_item', { fields: { LIST: this.listId(e.obj) }, inputs: { INDEX: this.value(arg) } });
      if (e.name === 'itemNumber' || e.name === 'item_number')
        return node('data_indexof', { fields: { LIST: this.listId(e.obj) }, inputs: { ITEM: this.value(arg) } });
    }
    return this.fail(
      `There is no value block for ".${e.name}()" with ${e.args.length} input${e.args.length === 1 ? '' : 's'}.`,
      e,
    );
  }

  private binary(e: Expr & { t: 'bin' }): BlockNode {
    const not = (A: BlockNode) => node('operator_not', { inputs: { A } });
    if (e.op === '&&' || e.op === '||')
      return node(e.op === '&&' ? 'operator_and' : 'operator_or', { inputs: { A: this.cond(e.a), B: this.cond(e.b) } });
    if (e.op === 'in') return this.contains(e.b, e.a);
    if (e.op === 'not in') return not(this.contains(e.b, e.a));
    const inputs = { A: this.value(e.a), B: this.value(e.b) };
    switch (e.op) {
      case '+': {
        return node(isText(e.a, inputs.A) || isText(e.b, inputs.B) ? 'operator_join' : 'operator_add', { inputs });
      }
      case '-':
        return node('operator_subtract', { inputs });
      case '*':
        return node('operator_multiply', { inputs });
      case '/':
        return node('operator_divide', { inputs });
      case '//':
        return node('operator_mathop', {
          fields: { OPERATOR: 'floor' },
          inputs: { NUM: node('operator_divide', { inputs }) },
        });
      case '%':
        return node('operator_mod', { inputs });
      case '<':
        return node('operator_lt', { inputs });
      case '>':
        return node('operator_gt', { inputs });
      case '==':
        return node('operator_equals', { inputs });
      // Scratch has no ≤, ≥ or ≠ block, so they are built from the opposite test.
      case '!=':
        return not(node('operator_equals', { inputs }));
      case '<=':
        return not(node('operator_gt', { inputs }));
      case '>=':
        return not(node('operator_lt', { inputs }));
    }
  }

  private callValue(e: Expr & { t: 'call' }): Value {
    const fn = ALIASES[e.fn] ?? e.fn;
    const first = e.args[0];
    if (e.args.length === 1 && first) {
      if (PASS_THROUGH.has(fn)) return this.value(first);
      if (fn === 'len') return this.length(first);
      if (Object.hasOwn(MATH_FUNCTIONS, fn))
        return node('operator_mathop', {
          fields: { OPERATOR: MATH_FUNCTIONS[fn]! },
          inputs: { NUM: this.value(first) },
        });
    }
    if (/^Math\.a?(sin|cos|tan)$|^math\.a?(sin|cos|tan)$/.test(fn))
      this.fail(`Use ${fn.slice(5)}(…) instead. It works in degrees.`, e);
    if (this.scope.procs.has(e.fn))
      this.fail('Custom blocks do not give back a value. Store the result in a variable instead.', e);
    const spec = this.spec(e);
    if (spec.shape !== 'reporter' && spec.shape !== 'boolean')
      this.fail(`${e.fn}() is a command and does not give back a value.`, e);
    return this.fromSpec(spec, e.args, e);
  }
}

const negate = (v: string): string => (v.startsWith('-') ? v.slice(1) : Number(v) === 0 ? v : `-${v}`);

function usesName(value: unknown, name: string): boolean {
  if (Array.isArray(value)) return value.some((v) => usesName(v, name));
  if (typeof value !== 'object' || value === null) return false;
  const n = value as { t?: string; v?: unknown; name?: unknown; start?: unknown; end?: unknown };
  if (n.t === 'name') return n.v === name;
  if (n.t === 'assign' && n.name === name) return true;
  if (n.t === 'count' && n.name === name) return usesName([n.end, n.start], name);
  return Object.values(value).some((v) => usesName(v, name));
}

export function lower(program: Program, project: Project, target: Target, lang: Lang): Lowered {
  const l = new Lowerer(project, target, lang);
  const scripts = l.run(program);
  return { scripts, notes: program.notes, variables: l.variables, lists: l.lists, procs: l.procs, errors: l.errors };
}
