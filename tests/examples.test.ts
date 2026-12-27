import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile, printTarget } from '../src/code';
import { importSb3 } from '../src/store/sb3';
import type { Target } from '../src/model/types';

/** Real projects dropped into `sb3-examples/`. Skipped when the folder is not there. */
const DIR = 'sb3-examples';
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.sb3')) : [];
const shape = (t: Pick<Target, 'scripts'>) =>
  JSON.stringify(
    t.scripts.map((s) => s.blocks),
    (k, v: unknown) =>
      k === 'id' || k === 'comment' || (k === 'inputs' && !Object.keys(v as object).length)
        ? undefined
        : v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
          : v,
  );

describe.skipIf(!files.length)('example projects', () => {
  it.each(files)('%s survives blocks → code → blocks', async (file) => {
    const { project, warnings } = await importSb3(new Uint8Array(readFileSync(`${DIR}/${file}`)), file, () =>
      Promise.resolve({ width: 10, height: 10 }),
    );
    if (process.env.VERBOSE)
      console.log(
        file,
        project.targets.map(
          (t) =>
            `${t.name}: ${t.scripts.length} scripts, ${t.costumes.length} costumes, ${t.sounds.length} sounds, ${t.variables.length} vars`,
        ),
        warnings,
      );
    const problems: string[] = [];
    for (const t of project.targets)
      for (const lang of ['js', 'py'] as const) {
        const { code } = printTarget(project, t, lang);
        const r = compile(code, project, t, lang);
        if (!r.ok)
          problems.push(
            ...r.errors
              .slice(0, 4)
              .map((e) => `${t.name} ${lang}: ${e.message} «${code.slice(Math.max(0, e.from - 30), e.to + 30)}»`),
          );
        else if (shape(r.patch) !== shape(t)) {
          const [a, b] = [shape(t), shape(r.patch)];
          let i = 0;
          while (a[i] === b[i]) i++;
          problems.push(
            `${t.name} ${lang}: differs\n  was ${a.slice(Math.max(0, i - 120), i + 120)}\n  now ${b.slice(Math.max(0, i - 120), i + 120)}`,
          );
        }
      }
    expect(problems).toEqual([]);
  });
});
