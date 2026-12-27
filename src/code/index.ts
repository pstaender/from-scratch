import { uid, type BlockNode, type Note, type Project, type Script, type Target } from '../model/types';
import { keepIds } from '../model/ids';
import { lower } from './lower';
import { parseJs } from './parse-js';
import { parsePy } from './parse-py';
import { CodeError, type Lang } from './syntax';

export { printTarget, type Printed } from './print';
export { CodeError, type Lang } from './syntax';

export type CodePatch = Pick<Target, 'scripts' | 'notes' | 'variables' | 'lists' | 'procs'>;
export type CodeResult = { ok: true; patch: CodePatch } | { ok: false; errors: CodeError[] };

const ROW = 56;

/** Rough block height, used to place scripts before Blockly has measured them. */
export const stackHeight = (blocks: readonly BlockNode[]): number =>
  blocks.reduce((sum, b) => {
    const mouths = Object.values(b.stacks ?? {}).reduce((h, s) => h + Math.max(32, stackHeight(s)) + 40, 0);
    return sum + ROW + mouths;
  }, 0);

function place(scripts: BlockNode[][], old: readonly Script[]): Script[] {
  const placed: Script[] = [];
  scripts.forEach((blocks, i) => {
    const was = old[i];
    const above = placed.filter((p) => !was || Math.abs(p.x - was.x) < 260);
    const floor = Math.max(24, ...above.map((p) => p.y + stackHeight(p.blocks) + 40));
    placed.push({
      x: was?.x ?? placed[0]?.x ?? 40,
      y: was ? Math.max(was.y, above.length ? floor : 0) : floor,
      blocks,
    });
  });
  return placed;
}

/** Turns source text into blocks for a sprite. Nothing is changed when there are errors. */
export function compile(source: string, project: Project, target: Target, lang: Lang): CodeResult {
  try {
    const program = lang === 'js' ? parseJs(source) : parsePy(source);
    const out = lower(program, project, target, lang);
    if (out.errors.length) return { ok: false, errors: out.errors };
    const notes: Note[] = out.notes.map((text, i) => ({
      ...(target.notes[i] ?? { id: uid(), x: 420, y: 40 + i * 180, width: 220, height: 140 }),
      text,
    }));
    const scripts = place(out.scripts, target.scripts);
    keepIds(target.scripts, scripts);
    return {
      ok: true,
      patch: {
        scripts,
        notes,
        variables: out.variables,
        lists: out.lists,
        procs: out.procs,
      },
    };
  } catch (e) {
    if (e instanceof CodeError) return { ok: false, errors: [e] };
    throw e;
  }
}
