import { isBlock, type BlockNode, type Script } from './types';

const shape = (b: BlockNode): string => JSON.stringify(b, (key, v: unknown) => (key === 'id' ? undefined : v));

/** Longest common run of partners, in order: pairs of positions in `a` and `b`. */
function inOrder<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): [number, number][] {
  const best = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      best[i]![j] = same(a[i]!, b[j]!) ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;)
    if (same(a[i]!, b[j]!)) pairs.push([i++, j++]);
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  return pairs;
}

/** Pairs what did not change first, then what lies between by a looser likeness. */
function partners<T>(a: readonly T[], b: readonly T[], exact: (x: T) => string, alike: (x: T) => string): [T, T][] {
  const keys = new Map([...a, ...b].map((x) => [x, exact(x)]));
  const anchors = inOrder(a, b, (x, y) => keys.get(x) === keys.get(y));
  const out: [T, T][] = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...anchors, [a.length, b.length] as const]) {
    const [left, right] = [a.slice(i, x), b.slice(j, y)];
    for (const [p, q] of inOrder(left, right, (u, v) => alike(u) === alike(v))) out.push([left[p]!, right[q]!]);
    if (x < a.length) out.push([a[x]!, b[y]!]);
    [i, j] = [x + 1, y + 1];
  }
  return out;
}

function adoptBlock(old: BlockNode, now: BlockNode): void {
  now.id = old.id;
  for (const [name, v] of Object.entries(now.inputs ?? {})) {
    const was = old.inputs?.[name];
    if (isBlock(v) && isBlock(was) && v.op === was.op) adoptBlock(was, v);
  }
  for (const [name, stack] of Object.entries(now.stacks ?? {})) adoptStack(old.stacks?.[name] ?? [], stack);
}
function adoptStack(old: readonly BlockNode[], now: readonly BlockNode[]): void {
  for (const [a, b] of partners(old, now, shape, (x) => x.op)) adoptBlock(a, b);
}

/** Gives freshly compiled blocks the ids of the blocks they replace, so running scripts find their place again. */
export function keepIds(old: readonly Script[], now: readonly Script[]): void {
  const whole = (s: Script): string => s.blocks.map(shape).join();
  const head = (s: Script): string => s.blocks[0]?.op + JSON.stringify(s.blocks[0]?.fields ?? {});
  for (const [a, b] of partners(old, now, whole, head)) adoptStack(a.blocks, b.blocks);
}
