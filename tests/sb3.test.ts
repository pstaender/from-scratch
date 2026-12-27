import { describe, expect, it } from 'vitest';
import { compile, printTarget } from '../src/code';
import { importSb3 } from '../src/store/sb3';
// @ts-expect-error plain JavaScript fixture shared with the browser test
import { sampleSb3 } from './sample-sb3.mjs';

const load = () => importSb3(sampleSb3() as Uint8Array, 'Sample', () => Promise.resolve({ width: 40, height: 20 }));

describe('.sb3 import', () => {
  it('reads sprites, scripts, custom blocks, comments and data', async () => {
    const { project, warnings } = await load();
    const walker = project.targets[1]!;
    expect(walker).toMatchObject({
      name: 'Walker',
      x: 12,
      y: -8,
      size: 80,
      direction: 45,
      rotationStyle: 'left-right',
    });
    expect(walker.lists[0]).toMatchObject({ name: 'bag', value: ['a', 2] });
    expect(project.monitors[0]).toMatchObject({ op: 'data_variable', param: 'v1' });
    expect(warnings).toEqual(['Blocks that could not be imported (1): music_playDrumForBeats.']);
    expect(printTarget(project, walker, 'js').code).toBe(`// free note

whenFlagClicked(() => {
  // jump twice
  for (let i = 0; i < 2; i++) {
    leap(5, mouseDown());
  }
  // (music_playDrumForBeats could not be imported)
  total_points = total_points;
  goTo("mouse-pointer");
  setSoundEffect("pan left/right", 30);
});

function leap(how_far, twice = false) {
  "no screen refresh";
  changeY(how_far);
}

total_points;
`);
  });
  it('produces code that compiles again', async () => {
    const { project } = await load();
    const walker = project.targets[1]!;
    for (const lang of ['js', 'py'] as const)
      expect(compile(printTarget(project, walker, lang).code, project, walker, lang)).toMatchObject({ ok: true });
  });
  it('explains files it cannot read', async () => {
    await expect(importSb3(new Uint8Array([1, 2, 3]), 'x', () => Promise.reject(new Error()))).rejects.toThrow(
      'not a readable .sb3',
    );
  });
});
