import * as Blockly from 'blockly/core';

/**
 * Selecting a block takes everything attached below it along: copying, cutting, duplicating and deleting work on
 * the whole stack. With Option, Ctrl or Cmd held down it is just the one block, also when dragging.
 */
let single = false;

const withoutShadows = (b: Blockly.Block): number => b.getDescendants(false).filter((x) => !x.isShadow()).length;

/** The part of Blockly's drag strategy that decides between a stack and a single block; it is protected there. */
interface Healing {
  shouldHealStack(e: PointerEvent | KeyboardEvent | undefined): boolean;
}

/** Changes Blockly once, for all workspaces. */
export function selectWholeStacks(): void {
  const { prototype } = Blockly.BlockSvg;
  const { toCopyData, checkAndDelete } = prototype;
  prototype.toCopyData = function (this: Blockly.BlockSvg, addNextBlocks = false) {
    return toCopyData.call(this, addNextBlocks || !single);
  };
  prototype.checkAndDelete = function (this: Blockly.BlockSvg) {
    if (single || this.outputConnection || this.workspace.isFlyout) return checkAndDelete.call(this);
    Blockly.Events.setGroup(true);
    this.workspace.hideChaff();
    this.dispose(false, true);
    Blockly.Events.setGroup(false);
  };
  const drag = Blockly.dragging.BlockDragStrategy.prototype as unknown as Healing;
  const { shouldHealStack } = drag;
  // Blockly itself only looks at Ctrl and Cmd.
  drag.shouldHealStack = function (this: Healing, e) {
    return e instanceof PointerEvent ? single : shouldHealStack.call(this, e);
  };
  const item = Blockly.ContextMenuRegistry.registry.getItem('blockDelete');
  if (item && 'displayText' in item)
    item.displayText = ({ block }) => {
      if (!block) return '';
      const next = single ? block.getNextBlock() : null;
      const n = withoutShadows(block) - (next ? withoutShadows(next) : 0);
      return n === 1 ? Blockly.Msg.DELETE_BLOCK! : Blockly.Msg.DELETE_X_BLOCKS!.replace('%1', String(n));
    };
}

/** Notes which keys are down while a block is picked. The class switches the outline of the attached blocks. */
export function listenForSingle(host: HTMLElement): () => void {
  const choose = (on: boolean) => {
    single = on;
    host.classList.toggle('fsSingle', on);
  };
  const pointer = (e: PointerEvent) => choose(e.altKey || e.ctrlKey || e.metaKey);
  // Moving on with the arrow keys selects whole stacks again.
  const key = (e: KeyboardEvent) => e.key.startsWith('Arrow') && !e.altKey && !e.ctrlKey && !e.metaKey && choose(false);
  choose(false);
  host.addEventListener('pointerdown', pointer, true);
  host.addEventListener('keydown', key, true);
  return () => {
    host.removeEventListener('pointerdown', pointer, true);
    host.removeEventListener('keydown', key, true);
  };
}
