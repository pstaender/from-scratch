import { isBlock, type BlockNode, type Script } from '../model/types';

/** Where a block sits: in which list, and in which mouth of which block. */
export interface Place {
  node: BlockNode;
  list: readonly BlockNode[];
  index: number;
  home: string;
}
type Places = ReadonlyMap<string, Place>;

/** Scripts are never changed in place, so every version needs to be looked through only once. */
const known = new WeakMap<readonly Script[], Places>();

export function placesOf(scripts: readonly Script[]): Places {
  let places = known.get(scripts);
  if (places) return places;
  const found = new Map<string, Place>();
  const visit = (list: readonly BlockNode[], home: string): void =>
    list.forEach((node, index) => {
      found.set(node.id, { node, list, index, home });
      for (const [slot, v] of Object.entries(node.inputs ?? {})) if (isBlock(v)) visit([v], `${node.id}/${slot}`);
      for (const [slot, stack] of Object.entries(node.stacks ?? {})) visit(stack, `${node.id}/${slot}`);
    });
  for (const s of scripts) visit(s.blocks, 'top');
  places = found;
  known.set(scripts, places);
  return places;
}
