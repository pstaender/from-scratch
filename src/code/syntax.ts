/** The small language both JavaScript and Python are parsed into before becoming blocks. */

export type Lang = 'js' | 'py';

export interface Range {
  from: number;
  to: number;
}

export class CodeError extends Error {
  constructor(
    message: string,
    readonly from: number,
    readonly to: number,
  ) {
    super(message);
  }
}

export type Expr = Range &
  (
    | { t: 'num'; v: string }
    | { t: 'str'; v: string }
    | { t: 'bool'; v: boolean }
    | { t: 'name'; v: string }
    /** `fn` may be dotted, e.g. `Math.floor`. */
    | { t: 'call'; fn: string; args: Expr[] }
    | { t: 'method'; obj: Expr; name: string; args: Expr[] }
    | { t: 'prop'; obj: Expr; name: string }
    | { t: 'index'; obj: Expr; index: Expr }
    | { t: 'neg' | 'not'; a: Expr }
    | { t: 'bin'; op: BinOp; a: Expr; b: Expr }
    | { t: 'list'; items: Expr[] }
    /** Template literal or f-string. */
    | { t: 'concat'; parts: Expr[] }
  );

export type BinOp =
  '+' | '-' | '*' | '/' | '//' | '%' | '<' | '>' | '<=' | '>=' | '==' | '!=' | '&&' | '||' | 'in' | 'not in';

export interface Param extends Range {
  name: string;
  bool: boolean;
}

export type Stmt = Range & { comment?: string; /** Preceded by a blank line. */ gap?: boolean } & (
    | { t: 'expr'; e: Expr }
    | { t: 'assign'; name: string; op: '=' | '+=' | '-=' | '*=' | '/=' | '%='; value: Expr; declare: boolean }
    | { t: 'setIndex'; obj: Expr; index: Expr; value: Expr }
    | { t: 'if'; test: Expr; then: Stmt[]; else: Stmt[] | null }
    | { t: 'while'; test: Expr; body: Stmt[] }
    /** for v in range(start, end, step) */
    | { t: 'count'; name: string; start: Expr | null; end: Expr; step: Expr | null; body: Stmt[] }
    /** C-style loop that is not a plain counter. */
    | { t: 'for'; init: Stmt[]; test: Expr; update: Stmt[]; body: Stmt[] }
    | { t: 'func'; name: string; params: Param[]; warp: boolean; body: Stmt[] }
    | { t: 'hat'; fn: string; args: Expr[]; body: Stmt[] }
    | { t: 'return' }
    | { t: 'pass' }
  );

export interface Program {
  body: Stmt[];
  /** Comments that stand on their own between scripts. */
  notes: string[];
}

export const NO_REFRESH = { js: 'no screen refresh', py: 'no_screen_refresh' } as const;

export const addComment = (s: { comment?: string }, text: string): void => {
  s.comment = s.comment === undefined ? text : `${s.comment}\n${text}`;
};

/** Number text that reads the same in a block, JavaScript and Python. */
export const isPlainNumber = (text: string): boolean => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(text);

export const numberText = (raw: string): string => {
  const clean = raw.replaceAll('_', '');
  return isPlainNumber(clean) ? clean : String(Number(clean));
};
