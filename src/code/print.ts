import { PROC_ARG, PROC_ARG_BOOL, PROC_CALL, PROC_DEF, SPEC_BY_OP, isHatOp, isReporterOp } from '../blocks/spec';
import { isBlock, type BlockNode, type ProcDef, type Project, type Target, type Value, walk } from '../model/types';
import { MATH_FUNCTIONS, buildScope, codeName, paramIdents, type Scope } from './names';
import { NO_REFRESH, isPlainNumber, type Lang } from './syntax';

export interface Printed {
  code: string;
  /** Block id → first and last line (1-based) of the code it became. */
  lines: Map<string, { from: number; to: number }>;
}

/** Binding strength, weakest first. */
const P = { or: 1, and: 2, not: 3, cmp: 4, add: 5, mul: 6, unary: 7, atom: 9 } as const;
interface Text {
  s: string;
  p: number;
}

const BINARY: Record<string, { js: string; py: string; p: number }> = {
  operator_add: { js: '+', py: '+', p: P.add },
  operator_subtract: { js: '-', py: '-', p: P.add },
  operator_multiply: { js: '*', py: '*', p: P.mul },
  operator_divide: { js: '/', py: '/', p: P.mul },
  operator_mod: { js: '%', py: '%', p: P.mul },
  operator_gt: { js: '>', py: '>', p: P.cmp },
  operator_lt: { js: '<', py: '<', p: P.cmp },
  operator_equals: { js: '==', py: '==', p: P.cmp },
  operator_and: { js: '&&', py: 'and', p: P.and },
  operator_or: { js: '||', py: 'or', p: P.or },
};
const MATH_BY_CHOICE = new Map(Object.entries(MATH_FUNCTIONS).map(([fn, choice]) => [choice, fn]));

class Printer {
  readonly out: string[] = [];
  readonly lines: Printed['lines'] = new Map();
  private depth = 0;
  private params = new Map<string, string>();
  private counter: string;

  constructor(
    private readonly scope: Scope,
    private readonly procs: readonly ProcDef[],
  ) {
    const taken = new Set(scope.data.keys());
    this.counter = scope.lang === 'py' ? '_' : (['i', 'n', 'k', 'counter'].find((x) => !taken.has(x)) ?? '$i');
  }

  private get js(): boolean {
    return this.scope.lang === 'js';
  }

  line(text: string): void {
    this.out.push(text ? (this.js ? '  ' : '    ').repeat(this.depth) + text : '');
  }

  comment(text: string): void {
    // Imported text can hold any line break, and JavaScript ends a comment at each of them.
    for (const l of text.split(/\r\n|[\n\r\u2028\u2029]/)) this.line(`${this.js ? '//' : '#'} ${l}`.trimEnd());
  }

  /** Comments on nested reporters have no line of their own, so they move up to the statement. */
  private statementComment(b: BlockNode): string {
    const parts: string[] = [];
    walk([{ ...b, stacks: {} }], (x) => x.comment && parts.push(x.comment));
    return parts.join('\n');
  }

  literal(text: string): Text {
    if (isPlainNumber(text)) return { s: text, p: text.startsWith('-') ? P.unary : P.atom };
    return { s: JSON.stringify(text), p: P.atom };
  }

  private value(b: BlockNode, name: string): Text {
    const v: Value | undefined = b.inputs?.[name];
    return isBlock(v) ? this.expr(v) : this.literal(v ?? '');
  }

  /** Arithmetic treats blank or wordy slots as 0; spell that out so `+` is never read as joining text. */
  private number(b: BlockNode, name: string): Text {
    const v = b.inputs?.[name];
    if (isBlock(v)) {
      const t = this.expr(v);
      // Adding to joined text would read as joining, so say that a number is meant.
      return v.op === 'operator_join' ? this.call(this.js ? 'Number' : 'float', [t.s]) : t;
    }
    return this.literal(isPlainNumber(v ?? '') ? v! : String(Number(v) || 0));
  }

  private cond(b: BlockNode, name: string): Text {
    const v = b.inputs?.[name];
    return isBlock(v) ? this.expr(v) : { s: this.js ? 'false' : 'False', p: P.atom };
  }

  private wrap(t: Text, min: number): string {
    return t.p < min ? `(${t.s})` : t.s;
  }

  private not(t: Text): Text {
    return this.js ? { s: `!${this.wrap(t, P.unary)}`, p: P.unary } : { s: `not ${this.wrap(t, P.add)}`, p: P.not };
  }

  private data(b: BlockNode): string {
    return this.scope.dataIdent.get(b.fields?.VARIABLE ?? b.fields?.LIST ?? '') ?? 'missing';
  }

  private call(fn: string, args: string[]): Text {
    return { s: `${fn}(${args.join(', ')})`, p: P.atom };
  }

  private method(b: BlockNode, js: string, py: string, ...args: string[]): Text {
    return this.call(
      `${this.data(b)}.${this.js ? js : py}`,
      args.map((a) => this.value(b, a).s),
    );
  }

  expr(b: BlockNode): Text {
    const bin = BINARY[b.op];
    if (bin) {
      const logic = bin.p <= P.and;
      const get = (n: string) => (logic ? this.cond(b, n) : bin.p >= P.add ? this.number(b, n) : this.value(b, n));
      // Comparisons never chain (Python would read a < b < c differently), so both sides bind tighter.
      const left = this.wrap(get('A'), bin.p === P.cmp ? P.add : bin.p);
      const right = this.wrap(get('B'), bin.p === P.cmp ? P.add : bin.p + 1);
      return { s: `${left} ${this.js ? bin.js : bin.py} ${right}`, p: bin.p };
    }
    switch (b.op) {
      case 'operator_not':
        return isBlock(b.inputs?.A) ? this.not(this.expr(b.inputs.A)) : { s: this.js ? 'true' : 'True', p: P.atom };
      case 'operator_mathop':
        return this.call(MATH_BY_CHOICE.get(b.fields?.OPERATOR ?? '') ?? 'abs', [this.value(b, 'NUM').s]);
      case 'data_variable':
      case 'data_list':
        return { s: this.data(b), p: P.atom };
      case 'data_item':
        return this.method(b, 'item', 'item', 'INDEX');
      case 'data_indexof':
        return this.method(b, 'itemNumber', 'item_number', 'ITEM');
      case 'data_length':
        return { s: this.js ? `${this.data(b)}.length` : `len(${this.data(b)})`, p: P.atom };
      case 'data_contains':
        return this.js
          ? this.method(b, 'includes', '', 'ITEM')
          : { s: `${this.wrap(this.value(b, 'ITEM'), P.add)} in ${this.data(b)}`, p: P.cmp };
      case PROC_ARG:
      case PROC_ARG_BOOL:
        return { s: this.params.get(b.fields?.NAME ?? '') ?? '""', p: P.atom };
      default:
        return this.generic(b);
    }
  }

  private generic(b: BlockNode): Text {
    const spec = SPEC_BY_OP.get(b.op);
    if (!spec) throw new Error(`Unknown block ${b.op}`);
    const args = Object.entries(spec.args).flatMap(([name, arg]) => {
      switch (arg.kind) {
        case 'stack':
          return [];
        // Dropdown choices stay text even when they look like numbers (the "1" key).
        case 'field':
          return [JSON.stringify(b.fields?.[name] ?? arg.def)];
        case 'var':
        case 'list':
          return [this.data(b)];
        case 'bool':
          return [this.cond(b, name).s];
        default:
          return [this.value(b, name).s];
      }
    });
    return this.call(codeName(spec.code, this.scope.lang), args);
  }

  private block(head: string, body: readonly BlockNode[] | undefined, foot?: string): void {
    this.line(head);
    this.body(body);
    if (this.js) this.line(foot ?? '}');
  }

  private body(body: readonly BlockNode[] | undefined): void {
    this.depth++;
    if (body?.length) this.stack(body);
    else if (!this.js) this.line('pass');
    this.depth--;
  }

  stack(blocks: readonly BlockNode[]): void {
    for (const b of blocks) {
      const comment = this.statementComment(b);
      if (comment) this.comment(comment);
      const from = this.out.length + 1;
      this.statement(b);
      this.lines.set(b.id, { from, to: this.out.length });
    }
  }

  private head(word: string, test: string): string {
    return this.js ? `${word} (${test}) {` : `${word} ${test}:`;
  }

  private statement(b: BlockNode): void {
    const end = this.js ? ';' : '';
    const stacks = b.stacks ?? {};
    switch (b.op) {
      case 'control_repeat': {
        const times = this.value(b, 'TIMES');
        const i = this.counter;
        return this.block(
          this.js
            ? `for (let ${i} = 0; ${i} < ${this.wrap(times, P.add)}; ${i}++) {`
            : `for ${i} in range(${times.s}):`,
          stacks.SUBSTACK,
        );
      }
      case 'control_forever':
        return this.block(this.head('while', this.js ? 'true' : 'True'), stacks.SUBSTACK);
      case 'control_repeatuntil': {
        // "until not x" reads better as `while (x)`.
        const v = b.inputs?.CONDITION;
        const test = isBlock(v) && v.op === 'operator_not' ? this.cond(v, 'A') : this.not(this.cond(b, 'CONDITION'));
        return this.block(this.head('while', test.s), stacks.SUBSTACK);
      }
      case 'control_if':
        return this.block(this.head('if', this.cond(b, 'CONDITION').s), stacks.SUBSTACK);
      case 'control_ifelse':
        return this.ifElse(b, 'if');
      case 'data_set':
        return this.line(`${this.data(b)} = ${this.value(b, 'VALUE').s}${end}`);
      case 'data_change':
        return this.line(`${this.data(b)} += ${this.number(b, 'VALUE').s}${end}`);
      case 'data_add':
        return this.line(this.method(b, 'push', 'append', 'ITEM').s + end);
      case 'data_delete':
        return this.line(this.method(b, 'deleteItem', 'delete_item', 'INDEX').s + end);
      case 'data_deleteall':
        return this.line(this.method(b, 'clear', 'clear').s + end);
      case 'data_insert':
        return this.line(this.method(b, 'insertItem', 'insert_item', 'INDEX', 'ITEM').s + end);
      case 'data_replace':
        return this.line(this.method(b, 'replaceItem', 'replace_item', 'INDEX', 'ITEM').s + end);
      case PROC_CALL: {
        const proc = this.procs.find((p) => p.id === b.fields?.PROC);
        const args = (proc?.parts ?? []).flatMap((p) =>
          p.kind === 'arg' ? [(p.type === 'boolean' ? this.cond(b, p.id) : this.value(b, p.id)).s] : [],
        );
        return this.line(this.call(this.scope.procIdent.get(b.fields?.PROC ?? '') ?? 'missing', args).s + end);
      }
      default:
        return this.line(this.expr(b).s + end);
    }
  }

  private ifElse(b: BlockNode, word: string): void {
    const js = this.js;
    this.line(this.head(word, this.cond(b, 'CONDITION').s));
    this.body(b.stacks?.SUBSTACK);
    const rest = b.stacks?.SUBSTACK2 ?? [];
    const only = rest.length === 1 ? rest[0]! : null;
    // A lone nested "if" becomes `else if`, unless it carries a comment that needs its own line.
    if (only && (only.op === 'control_if' || only.op === 'control_ifelse') && !this.statementComment(only)) {
      const from = this.out.length + 1;
      const next = js ? '} else if' : 'elif';
      if (only.op === 'control_ifelse') this.ifElse(only, next);
      else this.block(this.head(next, this.cond(only, 'CONDITION').s), only.stacks?.SUBSTACK);
      this.lines.set(only.id, { from, to: this.out.length });
      return;
    }
    this.line(js ? '} else {' : 'else:');
    this.body(rest);
    if (js) this.line('}');
  }

  script(blocks: readonly BlockNode[]): void {
    const [hat, ...rest] = blocks;
    if (!hat || !isHatOp(hat.op)) return this.stack(blocks);
    const comment = this.statementComment(hat);
    if (comment) this.comment(comment);
    const from = this.out.length + 1;
    if (hat.op === PROC_DEF) this.define(hat, rest);
    else {
      const call = this.generic(hat).s;
      const name = call.slice(0, call.indexOf('('));
      const args = call.slice(name.length + 1, -1);
      if (this.js) this.block(`${name}(${args ? `${args}, ` : ''}() => {`, rest, '});');
      else {
        this.line(args ? `@${call}` : `@${name}`);
        this.block(`def ${name.replace(/^when_(i_)?/, 'on_')}():`, rest);
      }
    }
    this.lines.set(hat.id, { from, to: this.out.length });
  }

  private define(hat: BlockNode, rest: readonly BlockNode[]): void {
    const proc = this.procs.find((p) => p.id === hat.fields?.PROC);
    if (!proc) return this.stack(rest);
    const args = proc.parts.filter((p) => p.kind === 'arg');
    const ids = paramIdents(proc, this.scope);
    this.params = new Map(args.map((a, i) => [a.name, ids[i]!]));
    const name = this.scope.procIdent.get(proc.id)!;
    if (this.js) {
      const list = args.map((a, i) => (a.type === 'boolean' ? `${ids[i]} = false` : ids[i]));
      this.line(`function ${name}(${list.join(', ')}) {`);
      if (proc.warp) this.line(`  "${NO_REFRESH.js}";`);
      this.body(rest);
      this.line('}');
    } else {
      if (proc.warp) this.line(`@${NO_REFRESH.py}`);
      this.line(`def ${name}(${args.map((a, i) => (a.type === 'boolean' ? `${ids[i]}: bool` : ids[i])).join(', ')}):`);
      this.body(rest);
    }
    this.params = new Map();
  }
}

/** Prints everything in a sprite's code area. */
export function printTarget(project: Project, target: Target, lang: Lang): Printed {
  const printer = new Printer(buildScope(project, target, lang), target.procs);
  let first = true;
  const gap = () => {
    if (!first) printer.line('');
    first = false;
  };
  for (const note of target.notes) {
    gap();
    printer.comment(note.text);
  }
  for (const script of target.scripts) {
    if (!script.blocks.length) continue;
    gap();
    // Parameters pulled out of their definition have no meaning on their own.
    if (script.blocks.length === 1 && isReporterOp(script.blocks[0]!.op)) printer.stack(script.blocks);
    else printer.script(script.blocks);
  }
  return { code: printer.out.length ? `${printer.out.join('\n')}\n` : '', lines: printer.lines };
}
