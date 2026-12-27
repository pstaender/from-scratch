import { SPECS } from '../blocks/spec';
import type { ProcDef, Project, Target } from '../model/types';
import type { Lang } from './syntax';

/** Links real names ("my variable") with the identifiers used in code (`my_variable`). */
export interface Scope {
  lang: Lang;
  /** variable / list id → identifier */
  dataIdent: Map<string, string>;
  data: Map<string, { id: string; kind: 'var' | 'list' }>;
  procIdent: Map<string, string>;
  procs: Map<string, ProcDef>;
}

const JS_WORDS =
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await async undefined NaN Infinity Math Number String console eval arguments implements interface package private protected public';
const PY_WORDS =
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield len range str float math random print round abs';

/** Block functions that wrap Scratch's "[sqrt] of" menu. */
export const MATH_FUNCTIONS: Readonly<Record<string, string>> = {
  abs: 'abs',
  floor: 'floor',
  ceiling: 'ceiling',
  sqrt: 'sqrt',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  asin: 'asin',
  acos: 'acos',
  atan: 'atan',
  ln: 'ln',
  log: 'log',
  exp: 'e ^',
  pow10: '10 ^',
};

export const snake = (camel: string): string =>
  camel
    .replace(/XY$/, '_xy')
    .replace(/([a-z])([A-Z0-9])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();

export const codeName = (code: string, lang: Lang): string => (lang === 'js' ? code : snake(code));

export function toIdent(name: string): string {
  const id = name
    .trim()
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/^_+(?=.)|(?<=.)_+$/g, '');
  if (!id || id === '_') return 'unnamed';
  return /^\p{L}|^_/u.test(id) ? id : `_${id}`;
}

const reservedCache = new Map<Lang, Set<string>>();
export function reserved(lang: Lang): Set<string> {
  let set = reservedCache.get(lang);
  if (!set) {
    set = new Set([...(lang === 'js' ? JS_WORDS : PY_WORDS).split(' '), ...Object.keys(MATH_FUNCTIONS), '_']);
    for (const s of SPECS) if (s.code) set.add(codeName(s.code, lang));
    if (lang === 'py') set.add('no_screen_refresh');
    reservedCache.set(lang, set);
  }
  return set;
}

export const procName = (p: ProcDef): string =>
  p.parts.flatMap((x) => (x.kind === 'label' ? [x.text] : [])).join(' ') || 'block';

export function buildScope(project: Project, target: Target, lang: Lang): Scope {
  const taken = new Set(reserved(lang));
  const claim = (name: string): string => {
    const base = toIdent(name);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    return id;
  };
  const scope: Scope = { lang, dataIdent: new Map(), data: new Map(), procIdent: new Map(), procs: new Map() };
  const owners = target.isStage ? [target] : [target, project.targets[0]!];
  for (const owner of owners) {
    for (const [kind, items] of [
      ['var', owner.variables],
      ['list', owner.lists],
    ] as const) {
      for (const item of items) {
        const id = claim(item.name);
        scope.dataIdent.set(item.id, id);
        scope.data.set(id, { id: item.id, kind });
      }
    }
  }
  for (const p of target.procs) {
    const id = claim(procName(p));
    scope.procIdent.set(p.id, id);
    scope.procs.set(id, p);
  }
  return scope;
}

/** Parameter identifiers of a custom block, kept clear of variables so nothing is shadowed. */
export function paramIdents(proc: ProcDef, scope: Scope): string[] {
  const taken = new Set([...reserved(scope.lang), ...scope.data.keys(), ...scope.procs.keys()]);
  return proc.parts.flatMap((part) => {
    if (part.kind !== 'arg') return [];
    const base = toIdent(part.name);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    return [id];
  });
}
