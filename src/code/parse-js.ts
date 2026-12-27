import { parse, type AnyNode, type Comment, type Expression, type Pattern, type Statement, type Node } from 'acorn';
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

const fail = (message: string, n: { start: number; end: number }): never => {
  throw new CodeError(message, n.start, n.end);
};
const at = (n: Node) => ({ from: n.start, to: n.end });

const BIN: Record<string, BinOp> = {
  '+': '+',
  '-': '-',
  '*': '*',
  '/': '/',
  '%': '%',
  '<': '<',
  '>': '>',
  '<=': '<=',
  '>=': '>=',
  '==': '==',
  '===': '==',
  '!=': '!=',
  '!==': '!=',
  '&&': '&&',
  '||': '||',
};

function dotted(n: AnyNode): string | null {
  if (n.type === 'Identifier') return n.name;
  if (n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier') {
    const obj = dotted(n.object);
    return obj && `${obj}.${n.property.name}`;
  }
  return null;
}

const NAMESPACES = /^(Math|console|Number|String)\./;

function expr(n: Expression | AnyNode): Expr {
  const r = at(n);
  switch (n.type) {
    case 'Literal':
      if (typeof n.value === 'number') return { ...r, t: 'num', v: numberText(n.raw ?? String(n.value)) };
      if (typeof n.value === 'string') return { ...r, t: 'str', v: n.value };
      if (typeof n.value === 'boolean') return { ...r, t: 'bool', v: n.value };
      break;
    case 'Identifier':
      return { ...r, t: 'name', v: n.name };
    case 'ParenthesizedExpression':
      return expr(n.expression);
    case 'AwaitExpression':
      return expr(n.argument);
    case 'TemplateLiteral': {
      const parts: Expr[] = [];
      n.quasis.forEach((q, i) => {
        if (q.value.cooked) parts.push({ ...at(q), t: 'str', v: q.value.cooked });
        if (n.expressions[i]) parts.push(expr(n.expressions[i]));
      });
      return { ...r, t: 'concat', parts };
    }
    case 'ArrayExpression':
      return {
        ...r,
        t: 'list',
        items: n.elements.map((e) =>
          !e || e.type === 'SpreadElement' ? fail('Only plain values can go in a list.', e ?? n) : expr(e),
        ),
      };
    case 'UnaryExpression':
      if (n.operator === '!') return { ...r, t: 'not', a: expr(n.argument) };
      if (n.operator === '-') return { ...r, t: 'neg', a: expr(n.argument) };
      if (n.operator === '+') return expr(n.argument);
      break;
    case 'BinaryExpression':
    case 'LogicalExpression': {
      const op = BIN[n.operator];
      if (op) return { ...r, t: 'bin', op, a: expr(n.left), b: expr(n.right) };
      return fail(`There is no block for the "${n.operator}" operator.`, n);
    }
    case 'MemberExpression':
      if (n.computed) return { ...r, t: 'index', obj: expr(n.object), index: expr(n.property) };
      if (n.property.type === 'Identifier') return { ...r, t: 'prop', obj: expr(n.object), name: n.property.name };
      break;
    case 'CallExpression': {
      const args = n.arguments.map((a) =>
        a.type === 'SpreadElement' ? fail('Spread (...) has no matching block.', a) : a,
      );
      const name = dotted(n.callee);
      if (name && (n.callee.type === 'Identifier' || NAMESPACES.test(name)))
        return { ...r, t: 'call', fn: name, args: args.map(expr) };
      if (n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.type === 'Identifier')
        return { ...r, t: 'method', obj: expr(n.callee.object), name: n.callee.property.name, args: args.map(expr) };
      break;
    }
    case 'ConditionalExpression':
      return fail('There is no block for "? :". Use if / else instead.', n);
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return fail('Functions can only be used with "when…" events here.', n);
    default:
  }
  return fail('This expression has no matching block.', n);
}

const body = (n: Statement): Stmt[] => (n.type === 'BlockStatement' ? n.body.flatMap(statement) : statement(n));

function assign(n: AnyNode): Stmt {
  const r = at(n);
  if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier')
    return {
      ...r,
      t: 'assign',
      name: n.argument.name,
      op: n.operator === '++' ? '+=' : '-=',
      value: { ...r, t: 'num', v: '1' },
      declare: false,
    };
  if (n.type === 'AssignmentExpression') {
    if (n.left.type === 'MemberExpression' && n.left.computed && n.operator === '=')
      return { ...r, t: 'setIndex', obj: expr(n.left.object), index: expr(n.left.property), value: expr(n.right) };
    if (n.left.type === 'Identifier' && /^[+\-*/%]?=$/.test(n.operator))
      return { ...r, t: 'assign', name: n.left.name, op: n.operator as '=', value: expr(n.right), declare: false };
  }
  return fail('This assignment has no matching block.', n);
}

function declarations(n: AnyNode): Stmt[] {
  if (n.type !== 'VariableDeclaration') return [assign(n)];
  return n.declarations.map((d) => {
    if (d.id.type !== 'Identifier') return fail('Declare one variable at a time.', d);
    return {
      ...at(d),
      t: 'assign',
      name: d.id.name,
      op: '=',
      declare: true,
      value: d.init ? expr(d.init) : { ...at(d), t: 'num', v: '0' },
    } satisfies Stmt;
  });
}

function params(list: Pattern[]): Param[] {
  return list.map((p) => {
    if (p.type === 'Identifier') return { ...at(p), name: p.name, bool: false };
    if (p.type === 'AssignmentPattern' && p.left.type === 'Identifier' && p.right.type === 'Literal')
      return { ...at(p), name: p.left.name, bool: typeof p.right.value === 'boolean' };
    return fail('Inputs must be plain names.', p);
  });
}

function statement(n: AnyNode): Stmt[] {
  const r = at(n);
  switch (n.type) {
    case 'EmptyStatement':
      return [];
    case 'BlockStatement':
      return n.body.flatMap(statement);
    case 'VariableDeclaration':
      return declarations(n);
    case 'ReturnStatement':
      if (n.argument) fail('Custom blocks cannot return a value. Store it in a variable instead.', n);
      return [{ ...r, t: 'return' }];
    case 'BreakStatement':
    case 'ContinueStatement':
      return fail(
        `There is no block for "${n.type === 'BreakStatement' ? 'break' : 'continue'}". Put the condition in the loop instead.`,
        n,
      );
    case 'IfStatement':
      return [
        { ...r, t: 'if', test: expr(n.test), then: body(n.consequent), else: n.alternate ? body(n.alternate) : null },
      ];
    case 'WhileStatement':
      return [{ ...r, t: 'while', test: expr(n.test), body: body(n.body) }];
    case 'ForStatement': {
      const init = n.init ? declarations(n.init) : [];
      const update = n.update ? [assign(n.update)] : [];
      const test: Expr = n.test ? expr(n.test) : { ...r, t: 'bool', v: true };
      const first = init[0];
      const step = update[0];
      if (
        init.length === 1 &&
        first?.t === 'assign' &&
        first.value.t === 'num' &&
        first.value.v === '0' &&
        test.t === 'bin' &&
        test.op === '<' &&
        test.a.t === 'name' &&
        test.a.v === first.name &&
        step?.t === 'assign' &&
        step.name === first.name &&
        step.op === '+=' &&
        step.value.t === 'num' &&
        step.value.v === '1'
      )
        return [{ ...r, t: 'count', name: first.name, start: null, end: test.b, step: null, body: body(n.body) }];
      return [{ ...r, t: 'for', init, test, update, body: body(n.body) }];
    }
    case 'FunctionDeclaration': {
      const warp = n.body.body.some((s) => s.type === 'ExpressionStatement' && s.directive === NO_REFRESH.js);
      const inner = n.body.body.filter((s) => !(s.type === 'ExpressionStatement' && s.directive));
      return [
        { ...r, t: 'func', name: n.id?.name ?? '', params: params(n.params), warp, body: inner.flatMap(statement) },
      ];
    }
    case 'ExpressionStatement': {
      let e: AnyNode = n.expression;
      while (e.type === 'AwaitExpression' || e.type === 'ParenthesizedExpression')
        e = e.type === 'AwaitExpression' ? e.argument : e.expression;
      if (e.type === 'AssignmentExpression' || e.type === 'UpdateExpression') return [{ ...assign(e), ...r }];
      const last = e.type === 'CallExpression' ? e.arguments.at(-1) : undefined;
      if (
        e.type === 'CallExpression' &&
        e.callee.type === 'Identifier' &&
        (last?.type === 'ArrowFunctionExpression' || last?.type === 'FunctionExpression')
      ) {
        const b = last.body;
        return [
          {
            ...r,
            t: 'hat',
            fn: e.callee.name,
            args: e.arguments.slice(0, -1).map(expr),
            body: b.type === 'BlockStatement' ? b.body.flatMap(statement) : [{ ...at(b), t: 'expr', e: expr(b) }],
          },
        ];
      }
      return [{ ...r, t: 'expr', e: expr(e) }];
    }
    default:
      return fail('This kind of statement has no matching block.', n);
  }
}

const commentText = (c: Comment): string =>
  c.type === 'Line'
    ? c.value.replace(/^ /, '').trimEnd()
    : c.value
        .split('\n')
        .map((l) => l.replace(/^\s*\*? ?/, '').trimEnd())
        .join('\n')
        .trim();

const bodies = (s: Stmt): Stmt[][] => {
  switch (s.t) {
    case 'if':
      return s.else ? [s.then, s.else] : [s.then];
    case 'while':
    case 'count':
    case 'for':
    case 'func':
    case 'hat':
      return [s.body];
    default:
      return [];
  }
};

/** Every comment ends up above a statement: the next one, or the one it trails. */
export function parseJs(source: string): Program {
  const comments: Comment[] = [];
  let ast;
  try {
    ast = parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      onComment: comments,
    });
  } catch (e) {
    const err = e as SyntaxError & { pos: number };
    throw new CodeError(err.message.replace(/ \(\d+:\d+\)$/, ''), err.pos, err.pos + 1);
  }
  const program: Program = { body: ast.body.flatMap(statement), notes: [] };
  const newlines = (a: number, b: number) => source.slice(a, b).split('\n').length - 1;

  // Adjacent line comments form one comment.
  const groups: { from: number; to: number; text: string }[] = [];
  for (const c of comments) {
    const prev = groups.at(-1);
    const ownLine = !source.slice(source.lastIndexOf('\n', c.start - 1) + 1, c.start).trim();
    if (
      prev &&
      ownLine &&
      !source.slice(prev.to, c.start).trim() &&
      newlines(prev.to, c.start) === 1 &&
      !source.slice(source.lastIndexOf('\n', prev.from - 1) + 1, prev.from).trim()
    ) {
      prev.to = c.end;
      prev.text += `\n${commentText(c)}`;
    } else groups.push({ from: c.start, to: c.end, text: commentText(c) });
  }

  const place = (c: (typeof groups)[number], list: Stmt[], owner: Stmt | null): void => {
    const inside = list.find((s) => s.from <= c.from && c.to <= s.to);
    if (inside) {
      const inner = bodies(inside);
      // Pick the branch that has a statement next to the comment.
      const branch =
        inner.findLast((b) => b.length && b[0]!.from <= c.from) ?? inner.find((b) => b.length && c.to <= b[0]!.from);
      if (!branch) return addComment(inside, c.text);
      const between = c.to <= branch[0]!.from ? source.slice(c.to, branch[0]!.from) : '';
      // Before the opening brace, or on its line: it describes the whole statement.
      if (between.includes('{') || (between && !newlines(source.lastIndexOf('{', c.from), c.from)))
        return addComment(inside, c.text);
      return place(c, branch, inside);
    }
    const prev = list.findLast((s) => s.to <= c.from);
    const next = list.find((s) => s.from >= c.to);
    if (prev && !newlines(prev.to, c.from)) return addComment(prev, c.text);
    if (!owner && (!next || newlines(c.to, next.from) > 1)) return void program.notes.push(c.text);
    const host = next ?? prev ?? owner;
    if (host) addComment(host, c.text);
  };
  for (const c of groups) place(c, program.body, null);

  let end = 0;
  for (const s of program.body) {
    s.gap = /\n[ \t\r]*\n/.test(source.slice(end, s.from));
    end = s.to;
  }
  return program;
}
