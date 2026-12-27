import { isBlock, type BlockNode, type Script } from '../model/types';

/** Where a block sits: in which list, and in which mouth of which block. */
export interface Place {
  node: BlockNode;
  list: readonly BlockNode[];
  index: number;
  home: string;
  /** The first block of the script it is in. */
  head: BlockNode;
}
type Places = ReadonlyMap<string, Place>;

/** Scripts are never changed in place, so every version needs to be looked through only once. */
const known = new WeakMap<readonly Script[], Places>();

export function placesOf(scripts: readonly Script[]): Places {
  let places = known.get(scripts);
  if (places) return places;
  const found = new Map<string, Place>();
  const visit = (list: readonly BlockNode[], home: string, head: BlockNode): void =>
    list.forEach((node, index) => {
      found.set(node.id, { node, list, index, home, head });
      for (const [slot, v] of Object.entries(node.inputs ?? {})) if (isBlock(v)) visit([v], `${node.id}/${slot}`, head);
      for (const [slot, stack] of Object.entries(node.stacks ?? {})) visit(stack, `${node.id}/${slot}`, head);
    });
  for (const s of scripts) if (s.blocks[0]) visit(s.blocks, 'top', s.blocks[0]);
  places = found;
  known.set(scripts, places);
  return places;
}
