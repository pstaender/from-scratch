import * as Blockly from 'blockly/core';

/**
 * A click selects one block. A double click selects it with everything attached below it: dragging, copying,
 * cutting, duplicating and deleting then work on the whole stack. Modifier keys make no difference.
 */
let whole = false;
export const wholeStackSelected = (): boolean => whole;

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
    return toCopyData.call(this, addNextBlocks || whole);
  };
  prototype.checkAndDelete = function (this: Blockly.BlockSvg) {
    if (!whole || this.outputConnection || this.workspace.isFlyout) return checkAndDelete.call(this);
    Blockly.Events.setGroup(true);
    this.workspace.hideChaff();
    this.dispose(false, true);
    Blockly.Events.setGroup(false);
  };
  const drag = Blockly.dragging.BlockDragStrategy.prototype as unknown as Healing;
  const { shouldHealStack } = drag;
  drag.shouldHealStack = function (this: Healing, e) {
    return !whole && (e instanceof PointerEvent || shouldHealStack.call(this, e));
  };
  const item = Blockly.ContextMenuRegistry.registry.getItem('blockDelete');
  if (item && 'displayText' in item)
    item.displayText = ({ block }) => {
      if (!block) return '';
      const next = whole ? null : block.getNextBlock();
      const n = withoutShadows(block) - (next ? withoutShadows(next) : 0);
      return n === 1 ? Blockly.Msg.DELETE_BLOCK! : Blockly.Msg.DELETE_X_BLOCKS!.replace('%1', String(n));
    };
}

/** Tells double clicks from single ones. The class switches the outline of the attached blocks. */
export function listenForDoubleClick(host: HTMLElement): () => void {
  const choose = (on: boolean) => {
    whole = on;
    host.classList.toggle('fsWholeStack', on);
  };
  const inside = (e: Event, selector: string) => e.target instanceof Element && !!e.target.closest(selector);
  // Menus and text fields float above the blocks and leave the selection alone.
  const floating = (e: Event) => inside(e, '.blocklyWidgetDiv, .blocklyDropDownDiv');
  let from = { x: 0, y: 0 };
  const pointer = (e: PointerEvent) => {
    from = { x: e.clientX, y: e.clientY };
    // A selected stack stays selected for now: this may become a drag, or open its menu.
    if (!floating(e) && !inside(e, '.blocklySelected')) choose(false);
  };
  const click = (e: MouseEvent) => {
    const dragged = Math.hypot(e.clientX - from.x, e.clientY - from.y) > Blockly.config.dragRadius;
    if (e.button === 0 && !e.ctrlKey && !dragged && !floating(e)) choose(false);
  };
  const double = (e: MouseEvent) => !floating(e) && inside(e, '.blocklySelected') && choose(true);
  const key = (e: KeyboardEvent) => e.key.startsWith('Arrow') && !floating(e) && choose(false);
  choose(false);
  host.addEventListener('pointerdown', pointer, true);
  host.addEventListener('click', click, true);
  host.addEventListener('dblclick', double, true);
  host.addEventListener('keydown', key, true);
  return () => {
    host.removeEventListener('pointerdown', pointer, true);
    host.removeEventListener('click', click, true);
    host.removeEventListener('dblclick', double, true);
    host.removeEventListener('keydown', key, true);
  };
}
