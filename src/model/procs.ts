import { PROC_ARG, PROC_ARG_BOOL, PROC_CALL, PROC_DEF } from '../blocks/spec';
import { isBlock, walk, type BlockNode, type ProcDef, type Script, type Target } from './types';

/** Custom blocks that are defined or still called somewhere. */
export function usedProcs(scripts: readonly Script[], procs: readonly ProcDef[]): ProcDef[] {
  const used = new Set<string>();
  for (const s of scripts)
    walk(s.blocks, (b) => (b.op === PROC_DEF || b.op === PROC_CALL) && used.add(b.fields?.PROC ?? ''));
  return procs.filter((p) => used.has(p.id));
}

/** Adds a custom block, or changes one and everything that refers to it. */
export function applyProc(t: Target, proc: ProcDef, defineAt: { x: number; y: number; id: string }): Partial<Target> {
  const old = t.procs.find((p) => p.id === proc.id);
  if (!old) {
    const define: BlockNode = { id: defineAt.id, op: PROC_DEF, fields: { PROC: proc.id } };
    return { procs: [...t.procs, proc], scripts: [...t.scripts, { x: defineAt.x, y: defineAt.y, blocks: [define] }] };
  }
  // Inputs keep their id, so renaming one can be carried into the script that uses it.
  const names = new Map<string, { name: string; type: string } | null>();
  for (const p of old.parts) {
    if (p.kind !== 'arg') continue;
    const now = proc.parts.find((q) => q.kind === 'arg' && q.id === p.id);
    names.set(p.name, now?.kind === 'arg' ? now : null);
  }
  const scripts = structuredClone(t.scripts);
  const keep = new Set(proc.parts.flatMap((p) => (p.kind === 'arg' ? [p.id] : [])));
  for (const s of scripts) {
    const inside = s.blocks[0]?.op === PROC_DEF && s.blocks[0].fields?.PROC === proc.id;
    walk(s.blocks, (b) => {
      if (b.op === PROC_CALL && b.fields?.PROC === proc.id && b.inputs)
        b.inputs = Object.fromEntries(Object.entries(b.inputs).filter(([k]) => keep.has(k)));
      if (!inside) return;
      for (const [k, v] of Object.entries(b.inputs ?? {})) {
        if (!isBlock(v) || (v.op !== PROC_ARG && v.op !== PROC_ARG_BOOL)) continue;
        const now = names.get(v.fields?.NAME ?? '');
        if (now === null) b.inputs![k] = v.op === PROC_ARG_BOOL ? null : '';
        else if (now) v.fields = { NAME: now.name };
      }
    });
  }
  return { procs: t.procs.map((p) => (p.id === proc.id ? proc : p)), scripts };
}
