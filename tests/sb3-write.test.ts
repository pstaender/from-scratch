import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { SPECS } from '../src/blocks/spec';
import { newProject } from '../src/model/factory';
import type { BlockNode, Project, Value } from '../src/model/types';
import { md5 } from '../src/store/md5';
import { importSb3, type Measure } from '../src/store/sb3';
import { writeSb3 } from '../src/store/sb3-write';
// @ts-expect-error plain JavaScript fixture shared with the browser test
import { sampleSb3 } from './sample-sb3.mjs';

/** Real sizes for PNG pictures, which decide their resolution. */
const measure: Measure = (data, format) => {
  if (format === 'svg') return Promise.resolve({ width: 40, height: 20 });
  const b = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
  return Promise.resolve(
    b.readUInt32BE(0) === 0x89504e47
      ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
      : { width: 40, height: 20 },
  );
};

/** Everything but the ids that are made afresh on every import. */
function plain(p: Project): unknown {
  const ids = new Map<string, string>();
  p.targets.forEach((t, i) => {
    ids.set(t.id, `target${i}`);
    for (const q of t.procs)
      ids.set(q.id, `proc ${JSON.stringify(q.parts.map((x) => (x.kind === 'label' ? x.text : x.type)))}`);
  });
  return JSON.parse(
    JSON.stringify({ targets: p.targets, monitors: p.monitors, extensions: p.extensions }),
    (k, v: unknown) => {
      if (k === 'id' && typeof v === 'string') return ids.get(v);
      // Custom blocks come in the order the file lists them, and lengths are kept in whole samples.
      if (k === 'procs')
        return (v as { id: string }[]).toSorted((a, b) => (ids.get(a.id) ?? a.id).localeCompare(ids.get(b.id) ?? b.id));
      if (k === 'duration') return Math.round((v as number) * 1000) / 1000;
      return typeof v === 'string' ? (ids.get(v) ?? v) : v;
    },
  );
}
const again = async (p: Project) => importSb3(await writeSb3(p, measure), p.name, measure);

const DIR = 'sb3-examples';
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.sb3')) : [];

describe('.sb3 export', () => {
  it('names assets by their MD5', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 7) % 256);
      expect(md5(bytes)).toBe(createHash('md5').update(bytes).digest('hex'));
    }
  });
  it('brings the sample back unchanged', async () => {
    const { project } = await importSb3(sampleSb3() as Uint8Array, 'Sample', measure);
    const { project: back, warnings } = await again(project);
    expect(warnings).toEqual([]);
    expect(plain(back)).toEqual(plain(project));
  });
  it('can write every block', async () => {
    const p = newProject('All');
    const [stage, sprite] = [p.targets[0]!, p.targets[1]!];
    const v = stage.variables[0]!.id;
    stage.lists.push({ id: 'list1', name: 'things', value: [1, 'two'] });
    for (const spec of SPECS.filter((s) => s.op !== 'text_show')) {
      const b: BlockNode = { id: spec.op, op: spec.op };
      for (const [name, a] of Object.entries(spec.args)) {
        if (a.kind === 'var') (b.fields ??= {})[name] = v;
        else if (a.kind === 'list') (b.fields ??= {})[name] = 'list1';
        else if (a.kind === 'field') (b.fields ??= {})[name] = a.def || 'backdrop1';
        else if (a.kind === 'stack') (b.stacks ??= {})[name] = [];
        else (b.inputs ??= {})[name] = (a.kind === 'bool' ? null : a.def || (a.kind === 'menu' ? 'x' : '')) as Value;
      }
      (spec.only === 'stage' ? stage : sprite).scripts.push({ x: 40, y: 40 + sprite.scripts.length * 10, blocks: [b] });
    }
    for (const [op, param] of [
      ['data_variable', v],
      ['data_list', 'list1'],
      ['sensing_current', 'day of week'],
      ['looks_costume', 'name'],
      ['motion_x', ''],
    ] as const)
      p.monitors.push({
        id: op,
        op,
        param,
        targetId: op.startsWith('data') || op === 'sensing_current' ? stage.id : sprite.id,
        mode: 'normal',
        min: 0,
        max: 100,
        x: 5,
        y: 5,
      });
    if (process.env.SB3_OUT) writeFileSync(`${process.env.SB3_OUT}/all.sb3`, await writeSb3(p, measure));
    const { project: back, warnings } = await again(p);
    expect(warnings).toEqual([]);
    const blocks = (q: Project) => (plain(q) as Project).targets.map((t) => t.scripts.map((s) => s.blocks));
    expect(blocks(back)).toEqual(blocks(p));
    expect(back.monitors.map((m) => [m.op, m.param])).toEqual(p.monitors.map((m) => [m.op, m.param]));
  });
  it('writes speech as three Scratch blocks and reads them back', async () => {
    const p = newProject('Speech');
    const speak = (VOICE: string, LANGUAGE: string): BlockNode => ({
      id: VOICE,
      op: 'sound_speak',
      comment: VOICE,
      inputs: { TEXT: 'Hi' },
      fields: { VOICE, LANGUAGE },
    });
    const blocks = [speak('male', 'German'), speak('female', 'English')];
    p.targets[1]!.scripts = [{ x: 40, y: 40, blocks }];
    const json = JSON.parse(strFromU8(unzipSync(await writeSb3(p, measure))['project.json']!)) as {
      extensions: string[];
      targets: { blocks: Record<string, { opcode: string }> }[];
    };
    expect(json.extensions).toEqual(['text2speech']);
    const used = Object.values(json.targets[1]!.blocks).map((b) => b.opcode);
    expect(used.filter((o) => /Block$/.test(o)).length).toBe(6);
    const { project: back, warnings } = await again(p);
    expect(warnings).toEqual([]);
    const scripts = (q: Project) => (plain(q) as Project).targets[1]!.scripts;
    expect(scripts(back)).toEqual(scripts(p));
  });
  it('writes shown text as a speech bubble', async () => {
    const p = newProject('Text');
    const fields = { FONT: 'Arial', STYLE: 'bold', ALIGN: 'center', EFFECT: 'no effect' };
    const inputs = { TEXT: 'Hi', SIZE: '40', COLOR: '#ff0000' };
    for (const t of p.targets) t.scripts = [{ x: 40, y: 40, blocks: [{ id: 'a', op: 'text_show', fields, inputs }] }];
    const { project: back, warnings } = await again(p);
    expect(warnings).toEqual([]);
    for (const t of back.targets)
      expect(t.scripts[0]!.blocks).toMatchObject([{ op: 'looks_say', inputs: { MESSAGE: 'Hi' } }]);
  });
  it.each(files)('%s stays the same through export and import', async (file) => {
    const { project } = await importSb3(new Uint8Array(readFileSync(`${DIR}/${file}`)), file, measure);
    const bytes = await writeSb3(project, measure);
    const { project: back } = await importSb3(bytes, file, measure);
    expect(plain(back)).toEqual(plain(project));
  });
});
