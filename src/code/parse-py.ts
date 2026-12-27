import {
  CodeError,
  NO_REFRESH,
  addComment,
  numberText,
  type BinOp,
  type Expr,
  type Param,
  type Program,
  type Stmt,
} from './syntax';

type Kind = 'name' | 'num' | 'str' | 'fstr' | 'op' | 'newline' | 'indent' | 'dedent' | 'comment' | 'eof';
interface Token {
  k: Kind;
  v: string;
  from: number;
  to: number;
  /** Comments: column, and whether code precedes it on the line. */
  col?: number;
  trailing?: boolean;
}

const NAME = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUM = /(\d[\d_]*\.?\d*|\.\d+)([eE][+-]?\d+)?/y;
const OP = /\*\*=?|\/\/=?|->|[+\-*/%<>=!]=|[-+*/%<>=()[\]{},:.@;]/y;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0', '\n': '' };

function tokenize(src: string, base = 0): Token[] {
  const out: Token[] = [];
  const indents = [0];
  let i = 0;
  let depth = 0;
  let lineStart = true;
  const push = (k: Kind, v: string, from: number, to: number, extra: Partial<Token> = {}) =>
    void out.push({ k, v, from: from + base, to: to + base, ...extra });
  const match = (re: RegExp): string | null => {
    re.lastIndex = i;
    return re.exec(src)?.[0] ?? null;
  };

  while (i < src.length) {
    if (lineStart && !depth) {
      const start = i;
      let col = 0;
      for (; src[i] === ' ' || src[i] === '\t'; i++) col += src[i] === '\t' ? 4 : 1;
      if (src[i] === '\r') i++;
      if (src[i] === '\n') {
        i++;
        continue;
      }
      if (i >= src.length) break;
      if (src[i] === '#') {
        const end = src.indexOf('\n', i) < 0 ? src.length : src.indexOf('\n', i);
        push(
          'comment',
          src
            .slice(i + 1, end)
            .replace(/^ /, '')
            .trimEnd(),
          i,
          end,
          { col },
        );
        i = Math.min(end + 1, src.length);
        continue;
      }
      if (col > indents.at(-1)!) {
        indents.push(col);
        push('indent', '', start, i);
      }
      while (col < indents.at(-1)!) {
        indents.pop();
        push('dedent', '', i, i);
        if (col > indents.at(-1)!)
          throw new CodeError('This line is not lined up with the ones above.', i + base, i + base + 1);
      }
      lineStart = false;
    }
    const ch = src[i]!;
    if (ch === '\n') {
      if (!depth) {
        push('newline', '', i, i + 1);
        lineStart = true;
      }
      i++;
    } else if (/\s/.test(ch)) i++;
    else if (ch === '\\' && /\r?\n/y.test(src.slice(i + 1, i + 3))) i = src.indexOf('\n', i) + 1;
    else if (ch === '#') {
      const end = src.indexOf('\n', i) < 0 ? src.length : src.indexOf('\n', i);
      push(
        'comment',
        src
          .slice(i + 1, end)
          .replace(/^ /, '')
          .trimEnd(),
        i,
        end,
        { trailing: true },
      );
      i = end;
    } else {
      const str = /([fFrRbBuU]{0,2})("""|'''|"|')/y;
      str.lastIndex = i;
      const open = str.exec(src);
      if (open) {
        const from = i;
        const quote = open[2]!;
        const prefix = open[1]!.toLowerCase();
        i += open[0].length;
        const start = i;
        while (i < src.length && !src.startsWith(quote, i)) {
          if (quote.length === 1 && src[i] === '\n') break;
          i += src[i] === '\\' ? 2 : 1;
        }
        if (!src.startsWith(quote, i))
          throw new CodeError('This text is missing its closing quote.', from + base, i + base);
        const raw = src.slice(start, i);
        i += quote.length;
        if (prefix.includes('f')) push('fstr', raw, from, i, { col: start + base });
        else push('str', prefix.includes('r') ? raw : unescape(raw), from, i);
        continue;
      }
      const word = match(NAME);
      const num = word ? null : match(NUM);
      const op = word || num ? null : match(OP);
      const text = word ?? num ?? op;
      if (!text) throw new CodeError(`Unexpected "${ch}".`, i + base, i + base + 1);
      if (op && '([{'.includes(op)) depth++;
      if (op && ')]}'.includes(op)) depth = Math.max(0, depth - 1);
      push(word ? 'name' : num ? 'num' : 'op', text, i, i + text.length);
      i += text.length;
    }
  }
  if (!lineStart) push('newline', '', src.length, src.length);
  while (indents.length > 1) {
    indents.pop();
    push('dedent', '', src.length, src.length);
  }
  push('eof', '', src.length, src.length);
  return out;
}

const unescape = (raw: string): string =>
  raw.replace(/\\(?:u([\da-fA-F]{4})|x([\da-fA-F]{2})|([\s\S]))/g, (_, u?: string, x?: string, c?: string) =>
    u || x ? String.fromCharCode(parseInt((u ?? x)!, 16)) : (ESCAPES[c!] ?? c!),
  );

const NAMESPACES = new Set(['math', 'random', 'time']);
const COMPARE = new Set(['<', '>', '<=', '>=', '==', '!=', 'in']);

class Parser {
  private i = 0;
  readonly notes: string[] = [];
  /** Own-line comments waiting for the next statement. */
  private pending: Token[] = [];

  constructor(
    private readonly tokens: Token[],
    private readonly source: string,
  ) {}

  private get tok(): Token {
    return this.tokens[this.i]!;
  }
  private is(v: string): boolean {
    return (this.tok.k === 'op' || this.tok.k === 'name') && this.tok.v === v;
  }
  private eat(v: string): boolean {
    if (!this.is(v)) return false;
    this.i++;
    return true;
  }
  private fail(message: string, t: { from: number; to: number } = this.tok): never {
    throw new CodeError(message, t.from, Math.max(t.to, t.from + 1));
  }
  private expect(v: string): Token {
    const t = this.tok;
    if (!this.eat(v)) this.fail(`Expected "${v}" here.`);
    return t;
  }
  private name(): Token {
    const t = this.tok;
    if (t.k !== 'name') this.fail('Expected a name here.');
    this.i++;
    return t;
  }
  private get last(): number {
    return this.tokens[this.i - 1]!.to;
  }

  program(): Program {
    const body = this.block(0, true);
    if (this.tok.k !== 'eof') this.fail('Unexpected indentation.');
    let end = 0;
    for (const s of body) {
      s.gap = /\n[ \t\r]*\n/.test(this.source.slice(end, s.from));
      end = s.to;
    }
    return { body, notes: this.notes };
  }

  private flushNotes(before: number): void {
    // Top level: a comment followed by a blank line stands on its own.
    let cut = 0;
    this.pending.forEach((c, i) => {
      const next = this.pending[i + 1]?.from ?? before;
      if (
        /\n[ \t\r]*\n/.test(this.source.slice(c.to, next)) ||
        (i === this.pending.length - 1 && before === this.source.length)
      ) {
        this.notes.push(
          this.pending
            .slice(cut, i + 1)
            .map((x) => x.v)
            .join('\n'),
        );
        cut = i + 1;
      }
    });
    this.pending = this.pending.slice(cut);
  }

  private block(col: number, top = false): Stmt[] {
    const out: Stmt[] = [];
    for (;;) {
      const t = this.tok;
      if (t.k === 'comment') {
        this.pending.push(t);
        this.i++;
      } else if (t.k === 'newline') this.i++;
      else if (t.k === 'dedent' || t.k === 'eof') break;
      else {
        if (top) this.flushNotes(t.from);
        const lead = this.pending.map((c) => c.v);
        this.pending = [];
        const made = this.statement();
        const first = made[0];
        if (first && lead.length) {
          const own = first.comment;
          first.comment = lead.join('\n');
          if (own !== undefined) addComment(first, own);
        } else if (lead.length && out.length) addComment(out.at(-1)!, lead.join('\n'));
        out.push(...made);
      }
    }
    if (top) this.flushNotes(this.source.length);
    else {
      // Comments under the last statement belong to it; less indented ones to whatever follows the block.
      const mine = this.pending.filter((c) => (c.col ?? 0) >= col);
      this.pending = this.pending.filter((c) => (c.col ?? 0) < col);
      if (mine.length && out.length) addComment(out.at(-1)!, mine.map((c) => c.v).join('\n'));
    }
    return out;
  }

  private trailing: string[] = [];

  private endLine(): void {
    if (this.eat(';')) return;
    if (this.tok.k === 'comment') {
      this.trailing.push(this.tok.v);
      this.i++;
    }
    if (this.tok.k !== 'newline' && this.tok.k !== 'eof') this.fail('Unexpected text; expected the end of the line.');
    if (this.tok.k === 'newline') this.i++;
  }

  private suite(): Stmt[] {
    this.expect(':');
    if (this.tok.k !== 'newline' && this.tok.k !== 'comment') return this.statement();
    this.endLine();
    // Comments can come before the first indented line.
    while (this.tok.k === 'comment') this.pending.push(this.tokens[this.i++]!);
    if ((this.tok.k as Kind) !== 'indent') this.fail('Expected an indented block. Use "pass" to leave it empty.');
    const col = this.source
      .slice(this.source.lastIndexOf('\n', this.tok.to - 1) + 1, this.tok.to)
      .replaceAll('\t', '    ').length;
    this.i++;
    const body = this.block(col);
    if ((this.tok.k as Kind) === 'dedent') this.i++;
    return body;
  }

  private statement(): Stmt[] {
    const outer = this.trailing;
    this.trailing = [];
    const from = this.tok.from;
    const made = this.inner(from);
    const first = made[0];
    if (first) for (const c of this.trailing) addComment(first, c);
    this.trailing = outer;
    return made;
  }

  private inner(from: number): Stmt[] {
    const done = <T extends object>(s: T): (T & { from: number; to: number })[] => [{ ...s, from, to: this.last }];
    if (this.is('@') || this.is('def')) return this.definition(from);
    if (this.eat('if')) return this.ifRest(from);
    if (this.eat('while')) {
      const test = this.expr();
      return done({ t: 'while' as const, test, body: this.suite() });
    }
    if (this.eat('for')) {
      const name = this.name().v;
      this.expect('in');
      const range = this.expr();
      if (range.t !== 'call' || range.fn !== 'range' || !range.args.length)
        this.fail('Only "for … in range(…)" has a matching block.', range);
      const [a, b, c] = range.args;
      return done({
        t: 'count' as const,
        name,
        start: b ? a! : null,
        end: b ?? a!,
        step: c ?? null,
        body: this.suite(),
      });
    }
    for (const word of ['break', 'continue'])
      if (this.is(word)) this.fail(`There is no block for "${word}". Put the condition in the loop instead.`);
    for (const word of ['class', 'try', 'with', 'lambda', 'raise', 'del', 'match', 'async'])
      if (this.is(word) && this.tokens[this.i + 1]?.k !== 'op') this.fail(`"${word}" has no matching block.`);
    if (this.is('import') || this.is('from') || this.is('global') || this.is('nonlocal')) {
      while (this.tok.k !== 'newline' && this.tok.k !== 'eof' && this.tok.k !== 'comment') this.i++;
      this.endLine();
      return [];
    }
    if (this.eat('pass')) {
      this.endLine();
      return done({ t: 'pass' as const });
    }
    if (this.eat('return')) {
      if (this.tok.k !== 'newline' && this.tok.k !== 'comment' && this.tok.k !== 'eof')
        this.fail('Custom blocks cannot return a value. Store it in a variable instead.');
      this.endLine();
      return done({ t: 'return' as const });
    }
    const e = this.expr();
    const op = this.tok;
    if (op.k === 'op' && /^[+\-*/%]?=$/.test(op.v)) {
      this.i++;
      const value = this.expr();
      this.endLine();
      if (e.t === 'name') return done({ t: 'assign' as const, name: e.v, op: op.v as '=', value, declare: false });
      if (e.t === 'index' && op.v === '=') return done({ t: 'setIndex' as const, obj: e.obj, index: e.index, value });
      this.fail('This assignment has no matching block.', e);
    }
    this.endLine();
    // A bare string is Python's other way to write a comment.
    if (e.t === 'str') return done({ t: 'pass' as const, comment: e.v.trim() });
    return done({ t: 'expr' as const, e });
  }

  private ifRest(from: number): Stmt[] {
    const test = this.expr();
    const then = this.suite();
    let other: Stmt[] | null = null;
    // Comments between the branches describe the branch that follows, if there is one.
    const mark = this.i;
    while (this.tok.k === 'comment') this.i++;
    if (this.is('elif') || this.is('else')) {
      const lead = [...this.pending.splice(0), ...this.tokens.slice(mark, this.i)].map((c) => c.v).join('\n');
      const start = this.tok.from;
      if (this.eat('elif')) other = this.ifRest(start);
      else {
        this.i++;
        other = this.suite();
      }
      const first = other[0];
      if (lead && first) first.comment = first.comment === undefined ? lead : `${lead}\n${first.comment}`;
    } else this.i = mark;
    return [{ t: 'if', test, then, else: other, from, to: this.last }];
  }

  private definition(from: number): Stmt[] {
    let hat: Expr | null = null;
    let warp = false;
    while (this.eat('@')) {
      const e = this.expr();
      this.endLine();
      if (e.t === 'name' && e.v === NO_REFRESH.py) warp = true;
      else if (e.t === 'name') hat = { ...e, t: 'call', fn: e.v, args: [] };
      else if (e.t === 'call') hat = e;
      else this.fail('Expected an event such as @when_flag_clicked.', e);
    }
    this.expect('def');
    const name = this.name().v;
    this.expect('(');
    const params: Param[] = [];
    while (!this.is(')')) {
      const p = this.name();
      let bool = false;
      if (this.eat(':')) bool = this.name().v === 'bool';
      if (this.eat('=')) bool ||= this.expr().t === 'bool';
      params.push({ from: p.from, to: p.to, name: p.v, bool });
      if (!this.eat(',')) break;
    }
    this.expect(')');
    if (this.eat('->')) this.expr();
    const body = this.suite();
    // Docstring
    const doc = body[0]?.t === 'pass' && body[0].comment !== undefined ? body.shift()!.comment : undefined;
    const range = { from, to: this.last, ...(doc === undefined ? {} : { comment: doc }) };
    if (hat?.t === 'call') return [{ ...range, t: 'hat', fn: hat.fn, args: hat.args, body }];
    return [{ ...range, t: 'func', name, params, warp, body }];
  }

  expr(): Expr {
    const e = this.or();
    if (this.is('if')) this.fail('There is no block for "a if b else c". Use if / else instead.');
    return e;
  }
  private or(): Expr {
    let a = this.and();
    while (this.eat('or')) a = this.bin('||', a, this.and());
    return a;
  }
  private and(): Expr {
    let a = this.not();
    while (this.eat('and')) a = this.bin('&&', a, this.not());
    return a;
  }
  private not(): Expr {
    const from = this.tok.from;
    if (!this.eat('not')) return this.compare();
    const a = this.not();
    return { t: 'not', a, from, to: a.to };
  }
  private bin(op: BinOp, a: Expr, b: Expr): Expr {
    return { t: 'bin', op, a, b, from: a.from, to: b.to };
  }
  private compare(): Expr {
    let left = this.sum();
    let all: Expr | null = null;
    for (;;) {
      let op: BinOp;
      if ((this.tok.k === 'op' || this.tok.k === 'name') && COMPARE.has(this.tok.v))
        op = this.tokens[this.i++]!.v as BinOp;
      else if (this.is('not') && this.tokens[this.i + 1]?.v === 'in') {
        this.i += 2;
        op = 'not in';
      } else if (this.eat('is')) op = this.eat('not') ? '!=' : '==';
      else return all ?? left;
      const right = this.sum();
      const part = this.bin(op, left, right);
      all = all ? this.bin('&&', all, part) : part;
      left = right;
    }
  }
  private sum(): Expr {
    let a = this.term();
    while (this.is('+') || this.is('-')) a = this.bin(this.tokens[this.i++]!.v as BinOp, a, this.term());
    return a;
  }
  private term(): Expr {
    let a = this.unary();
    while (this.is('*') || this.is('/') || this.is('//') || this.is('%'))
      a = this.bin(this.tokens[this.i++]!.v as BinOp, a, this.unary());
    return a;
  }
  private unary(): Expr {
    const from = this.tok.from;
    if (this.eat('+')) return this.unary();
    if (this.eat('-')) {
      const a = this.unary();
      return { t: 'neg', a, from, to: a.to };
    }
    const a = this.postfix();
    if (this.is('**')) this.fail('There is no block for the "**" operator.');
    return a;
  }
  private args(close: string): Expr[] {
    const out: Expr[] = [];
    while (!this.is(close)) {
      out.push(this.expr());
      if (!this.eat(',')) break;
    }
    this.expect(close);
    return out;
  }
  private postfix(): Expr {
    let e = this.atom();
    for (;;) {
      if (this.eat('.')) {
        const name = this.name().v;
        const range = () => ({ from: e.from, to: this.last });
        if (this.eat('(')) {
          const args = this.args(')');
          e =
            e.t === 'name' && NAMESPACES.has(e.v)
              ? { t: 'call', fn: `${e.v}.${name}`, args, ...range() }
              : { t: 'method', obj: e, name, args, ...range() };
        } else e = { t: 'prop', obj: e, name, ...range() };
      } else if (this.is('(')) {
        if (e.t !== 'name') this.fail('This cannot be called.', e);
        this.i++;
        const args = this.args(')');
        e = { t: 'call', fn: e.v, args, from: e.from, to: this.last };
      } else if (this.eat('[')) {
        const index = this.expr();
        this.expect(']');
        e = { t: 'index', obj: e, index, from: e.from, to: this.last };
      } else return e;
    }
  }
  private atom(): Expr {
    const t = this.tok;
    const r = { from: t.from, to: t.to };
    switch (t.k) {
      case 'num':
        this.i++;
        return { ...r, t: 'num', v: numberText(t.v) };
      case 'str': {
        let v = '';
        while (this.tok.k === 'str') v += this.tokens[this.i++]!.v;
        return { t: 'str', v, from: t.from, to: this.last };
      }
      case 'fstr':
        this.i++;
        return { ...r, t: 'concat', parts: this.fstring(t) };
      case 'name':
        this.i++;
        if (t.v === 'True' || t.v === 'False') return { ...r, t: 'bool', v: t.v === 'True' };
        if (t.v === 'None') return { ...r, t: 'str', v: '' };
        return { ...r, t: 'name', v: t.v };
      case 'op':
        if (this.eat('(')) {
          const e = this.expr();
          this.expect(')');
          return e;
        }
        if (this.eat('[')) {
          const items = this.args(']');
          return { t: 'list', items, from: t.from, to: this.last };
        }
        break;
      default:
    }
    return this.fail(
      t.k === 'newline' || t.k === 'eof' ? 'Something is missing at the end of this line.' : 'Expected a value here.',
    );
  }

  private fstring(t: Token): Expr[] {
    const parts: Expr[] = [];
    const r = { from: t.from, to: t.to };
    let text = '';
    const flush = () => {
      if (text) parts.push({ ...r, t: 'str', v: unescape(text) });
      text = '';
    };
    for (let i = 0; i < t.v.length; i++) {
      const two = t.v.slice(i, i + 2);
      if (two === '{{' || two === '}}') {
        text += two[0];
        i++;
      } else if (t.v[i] === '{') {
        const end = t.v.indexOf('}', i);
        if (end < 0) this.fail('This f-string is missing a "}".', t);
        flush();
        const inner = tokenize(t.v.slice(i + 1, end), t.col! + i + 1);
        const p = new Parser(inner, this.source);
        parts.push(p.expr());
        if (p.tok.k !== 'newline' && p.tok.k !== 'eof')
          this.fail('Format options in f-strings have no matching block.', t);
        i = end;
      } else text += t.v[i];
    }
    flush();
    return parts;
  }
}

export function parsePy(source: string): Program {
  return new Parser(tokenize(source), source).program();
}
