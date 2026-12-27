import { expect, it } from 'vitest';
import { keepIds } from '../src/model/ids';
import type { BlockNode, Script } from '../src/model/types';

let n = 0;
const b = (op: string, value = '', stack?: BlockNode[]): BlockNode => ({
  id: `id${n++}`,
  op,
  inputs: { V: value },
  ...(stack ? { stacks: { S: stack } } : {}),
});
const script = (...blocks: BlockNode[]): Script => ({ x: 0, y: 0, blocks });
const ids = (s: Script) => s.blocks.map((x) => x.id);

it('keeps ids through changed values, insertions and removals', () => {
  const old = script(b('hat'), b('move', '1'), b('move', '2'), b('say', 'a'));
  const now = script(b('hat'), b('turn'), b('move', '2'), b('say', 'b'));
  const turn = now.blocks[1]!.id;
  keepIds([old], [now]);
  expect(ids(now)).toEqual([old.blocks[0]!.id, turn, old.blocks[2]!.id, old.blocks[3]!.id]);
});
it('looks into loops', () => {
  const old = script(b('hat'), b('loop', '', [b('move', '1'), b('hide')]));
  const now = script(b('hat'), b('loop', '', [b('move', '5'), b('hide')]));
  keepIds([old], [now]);
  expect(now.blocks[1]!.stacks!.S!.map((x) => x.id)).toEqual(old.blocks[1]!.stacks!.S!.map((x) => x.id));
});
it('never gives an id twice', () => {
  const old = [script(b('hat'), b('move')), script(b('hat'), b('move'))];
  const now = [script(b('hat'), b('move')), script(b('hat'), b('move')), script(b('hat'), b('move'), b('move'))];
  keepIds(old, now);
  const all = now.flatMap(ids);
  expect(new Set(all).size).toBe(all.length);
});
