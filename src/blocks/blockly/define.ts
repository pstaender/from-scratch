import * as Blockly from 'blockly/core';
import { ContinuousFlyout, registerContinuousToolbox } from '@blockly/continuous-toolbox';
import { FieldColourHsvSliders } from '@blockly/field-colour-hsv-sliders';
import { tb } from '../../i18n';
import type { ProcDef } from '../../model/types';
import { BLOCK_ICONS } from '../../ui/icons';
import { CATEGORIES, type CategoryId } from '../palette';
import {
  OTHER_SCRIPTS,
  PROC_ARG,
  PROC_ARG_BOOL,
  PROC_CALL,
  PROC_DEF,
  SPECS,
  type BlockSpec,
  type MenuId,
} from '../spec';
import { selectWholeStacks } from './selection';
import { FieldData, FieldMenu, FieldLines, FieldNumberText } from './fields';

export const SLOT_NUM = 'slot_num';
export const SLOT_TEXT = 'slot_text';
export const SLOT_COLOR = 'slot_color';
export const menuType = (menu: MenuId): string => `menu_${menu}`;
/** Name of the single field in every slot block. */
export const SLOT_FIELD = 'V';

const VALUE_TYPES = ['Number', 'String'];

const theme = (name: string, c: { paper: string; card: string; ink: string; bar: string }) =>
  Blockly.Theme.defineTheme(name, {
    name,
    base: Blockly.Themes.Zelos,
    startHats: false,
    fontStyle: { family: '"Inter Variable", system-ui, "Segoe UI", sans-serif', weight: '600', size: 11 },
    componentStyles: {
      workspaceBackgroundColour: c.paper,
      toolboxBackgroundColour: c.card,
      toolboxForegroundColour: c.ink,
      flyoutBackgroundColour: c.card === '#ffffff' ? '#f2f2f2' : '#1f2123',
      flyoutForegroundColour: c.ink,
      flyoutOpacity: 1,
      scrollbarColour: c.bar,
      scrollbarOpacity: 0.7,
    },
    blockStyles: Object.fromEntries(
      Object.entries(CATEGORIES).flatMap(([id, x]) => [
        [id, { colourPrimary: x.primary, colourSecondary: x.secondary, colourTertiary: x.tertiary }],
        [
          `${id}_hat`,
          { colourPrimary: x.primary, colourSecondary: x.secondary, colourTertiary: x.tertiary, hat: 'cap' },
        ],
        [`${id}_menu`, { colourPrimary: x.secondary, colourSecondary: x.secondary, colourTertiary: x.tertiary }],
      ]),
    ),
    categoryStyles: Object.fromEntries(Object.entries(CATEGORIES).map(([id, x]) => [id, { colour: x.primary }])),
  });
export const THEMES = {
  light: theme('from-scratch', { paper: '#fafafa', card: '#ffffff', ink: '#3c4043', bar: '#bdbdbd' }),
  dark: theme('from-scratch-dark', { paper: '#26282b', card: '#2d2f33', ink: '#e4e6e8', bar: '#6a6e74' }),
};

type Block = Blockly.Block;

function setShape(block: Block, shape: BlockSpec['shape']): void {
  switch (shape) {
    case 'reporter':
      return block.setOutput(true, VALUE_TYPES);
    case 'boolean':
      return block.setOutput(true, 'Boolean');
    case 'hat':
      // Blockly applies the style again now and then, so the arch must be part of it.
      block.setStyle(`${block.getStyleName()}_hat`);
      return block.setNextStatement(true);
    case 'cap':
      return block.setPreviousStatement(true);
    case 'stack':
      block.setPreviousStatement(true);
      block.setNextStatement(true);
  }
}

const named = (field: Blockly.Field, name: string): Blockly.Field => {
  field.name = name;
  return field;
};

/** Lays out `text` with its arguments, one Blockly input per slot. */
function layout(block: Block, spec: BlockSpec): void {
  const rows = tb(spec.text).split('\n');
  // A mouth starts a row by itself; without one, rows have to be ended.
  const mouths = Object.values(spec.args).some((a) => a.kind === 'stack');
  rows.forEach((row, i) => {
    let pending: Blockly.Field[] = [];
    let align = Blockly.inputs.Align.LEFT;
    const fill = (input: Blockly.Input) => {
      for (const field of pending) input.appendField(field, field.name);
      pending = [];
      input.setAlign(align);
    };
    for (const piece of row.split(/(\{[^}]+\})/)) {
      const name = /^\{(.+)\}$/.exec(piece)?.[1];
      if (!name) {
        if (piece.trim()) pending.push(new Blockly.FieldLabel(piece.trim()));
      } else if (name.startsWith('#')) {
        const icon = BLOCK_ICONS[name.slice(1)]!;
        if (name === '#loop') align = Blockly.inputs.Align.RIGHT;
        pending.push(new Blockly.FieldImage(icon.src, 22, 22, icon.alt));
      } else {
        const arg = spec.args[name]!;
        if (arg.kind === 'stack') fill(block.appendStatementInput(name));
        else if (arg.kind === 'field') pending.push(named(new FieldMenu(arg.menu, arg.def), name));
        else if (arg.kind === 'var' || arg.kind === 'list')
          pending.push(named(new FieldData(arg.kind === 'var' ? 'variables' : 'lists'), name));
        else {
          const input = block.appendValueInput(name);
          if (arg.kind === 'bool') input.setCheck('Boolean');
          fill(input);
        }
      }
    }
    if (!mouths && i < rows.length - 1) fill(block.appendEndRowInput());
    else if (pending.length) fill(block.appendDummyInput());
  });
}

/** Blockly stores x from the right edge of the view when writing goes right to left. */
export const stateX = (ws: Blockly.WorkspaceSvg, x: number): number => (ws.RTL ? ws.getWidth() - x : x);

/** Dragging an input out of a definition leaves the original and drags a copy. */
class CopyOnDrag implements Blockly.IDragStrategy {
  private copy: Blockly.BlockSvg | null = null;
  constructor(private readonly block: Blockly.BlockSvg) {}
  isMovable(): boolean {
    return true;
  }
  startDrag(e?: PointerEvent | KeyboardEvent): Blockly.IDraggable {
    const at = this.block.getRelativeToSurfaceXY();
    const copy = Blockly.serialization.blocks.append(
      {
        type: this.block.type,
        fields: { NAME: this.block.getFieldValue('NAME') as string },
        x: stateX(this.block.workspace, at.x),
        y: at.y,
      },
      this.block.workspace,
    ) as Blockly.BlockSvg;
    this.copy = copy;
    return copy.startDrag(e);
  }
  drag(to: Blockly.utils.Coordinate, e?: PointerEvent | KeyboardEvent): void {
    this.copy?.drag(to, e);
  }
  endDrag(
    e: PointerEvent | KeyboardEvent | undefined,
    disposition: Parameters<Blockly.IDragStrategy['endDrag']>[1],
  ): void {
    this.copy?.endDrag(e, disposition);
    this.copy = null;
  }
  revertDrag(): void {
    this.copy?.dispose();
    this.copy = null;
  }
}

export interface ProcBlock extends Block {
  proc: ProcDef;
}
const EMPTY_PROC: ProcDef = { id: '', parts: [{ kind: 'label', text: 'block' }], warp: false };

function procShape(block: ProcBlock, isDef: boolean): void {
  let labels: string[] = isDef ? [tb('define')] : [];
  const flush = (input: Blockly.Input) => {
    for (const l of labels) input.appendField(l);
    labels = [];
  };
  block.proc.parts.forEach((p, i) => {
    if (p.kind === 'label') return void labels.push(p.text);
    const input = block.appendValueInput(isDef ? `ARG${i}` : p.id);
    if (p.type === 'boolean') input.setCheck('Boolean');
    flush(input);
    if (!isDef) return;
    const arg = block.workspace.newBlock(p.type === 'boolean' ? PROC_ARG_BOOL : PROC_ARG);
    arg.setFieldValue(p.name, 'NAME');
    arg.setDeletable(false);
    if (arg instanceof Blockly.BlockSvg) {
      arg.initSvg();
      if (!block.isInFlyout) arg.setDragStrategy(new CopyOnDrag(arg));
    }
    input.connection!.connect(arg.outputConnection!);
  });
  if (labels.length) flush(block.appendDummyInput());
}

export const BLOCK_SCALE = 0.72;

/** Zooming the workspace leaves the palette at its normal size. */
export class FixedScaleFlyout extends ContinuousFlyout {
  /** Runs whenever the palette has been laid out, which Blockly also does on zoom. */
  afterLayout: (() => void) | null = null;

  override getFlyoutScale(): number {
    return BLOCK_SCALE;
  }
  protected override layout_(contents: Blockly.FlyoutItem[]): void {
    super.layout_(contents);
    this.getWorkspace().scale = BLOCK_SCALE;
    this.afterLayout?.();
  }
  /** Lines the blocks up a second time when writing goes right to left. */
  protected override reflowInternal_(): void {
    super.reflowInternal_();
    if (this.RTL) this.afterLayout?.();
  }
}

/** Blockly's comment icon, drawn as a small note and showing its text on hover. */
class NoteIcon extends Blockly.icons.CommentIcon {
  private tip: SVGTitleElement | null = null;
  override initView(listener: (e: PointerEvent) => void): void {
    if (this.svgRoot) return;
    super.initView(listener);
    const root = this.svgRoot as unknown as SVGGElement;
    root.replaceChildren();
    const { createSvgElement } = Blockly.utils.dom;
    createSvgElement(
      'rect',
      { x: 0.5, y: 0.5, width: 16, height: 16, rx: 3, fill: '#fff3b8', stroke: '#7a6420' },
      root,
    );
    createSvgElement(
      'path',
      { d: 'M4 5.5h9M4 8.5h9M4 11.5h5', stroke: '#7a6420', 'stroke-width': 1.4, 'stroke-linecap': 'round' },
      root,
    );
    this.tip = createSvgElement<SVGTitleElement>('title', {}, root);
    this.tip.textContent = this.getText();
  }
  override setText(text: string): void {
    super.setText(text);
    if (this.tip) this.tip.textContent = text;
  }
  override loadState(state: Blockly.icons.CommentState): void {
    super.loadState(state);
    if (this.tip) this.tip.textContent = this.getText();
  }
  override onTextChange(): void {
    super.onTextChange();
    if (this.tip) this.tip.textContent = this.getText();
  }
}

let done = false;
export function defineBlocks(): void {
  if (done) return;
  done = true;
  registerContinuousToolbox();
  selectWholeStacks();
  Blockly.registry.register(Blockly.registry.Type.FLYOUTS_VERTICAL_TOOLBOX, 'FixedScaleFlyout', FixedScaleFlyout, true);
  Blockly.icons.registry.unregister(Blockly.icons.IconType.COMMENT.toString());
  Blockly.icons.registry.register(Blockly.icons.IconType.COMMENT, NoteIcon);

  for (const spec of SPECS) {
    Blockly.Blocks[spec.op] = {
      init(this: Block) {
        this.setStyle(spec.cat);
        layout(this, spec);
        this.setInputsInline(true);
        setShape(this, spec.shape);
        if (spec.op !== 'control_stop') return;
        // Only "stop other scripts" lets the script carry on.
        this.setNextStatement(false);
        this.getField('WHAT')!.setValidator((v: string) => {
          if (v !== OTHER_SCRIPTS && this.nextConnection?.isConnected()) this.nextConnection.disconnect();
          this.setNextStatement(v === OTHER_SCRIPTS);
          return v;
        });
      },
    };
  }

  const slot = (type: string, style: CategoryId | null, field: () => Blockly.Field) => {
    Blockly.Blocks[type] = {
      init(this: Block) {
        if (style) this.setStyle(`${style}_menu`);
        else this.setColour('#ffffff');
        this.appendDummyInput().appendField(field(), SLOT_FIELD);
        this.setOutput(true, VALUE_TYPES);
      },
    };
  };
  slot(SLOT_NUM, null, () => new FieldNumberText(''));
  slot(SLOT_TEXT, null, () => new FieldLines(''));
  slot(SLOT_COLOR, null, () => new FieldColourHsvSliders('#2e7bd6'));
  for (const spec of SPECS)
    for (const arg of Object.values(spec.args))
      if (arg.kind === 'menu') slot(menuType(arg.menu), spec.cat, () => new FieldMenu(arg.menu, arg.def));

  for (const [op, shape] of [
    [PROC_ARG, 'reporter'],
    [PROC_ARG_BOOL, 'boolean'],
  ] as const) {
    Blockly.Blocks[op] = {
      init(this: Block) {
        this.setStyle('myblocks');
        this.appendDummyInput().appendField(new Blockly.FieldLabelSerializable(''), 'NAME');
        setShape(this, shape);
      },
    };
  }
  for (const op of [PROC_DEF, PROC_CALL]) {
    Blockly.Blocks[op] = {
      init(this: ProcBlock) {
        this.proc = EMPTY_PROC;
        this.setStyle('myblocks');
        this.setInputsInline(true);
        setShape(this, op === PROC_DEF ? 'hat' : 'stack');
      },
      saveExtraState(this: ProcBlock) {
        return structuredClone(this.proc);
      },
      loadExtraState(this: ProcBlock, state: ProcDef) {
        this.proc = structuredClone(state);
        procShape(this, op === PROC_DEF);
      },
    };
  }
}
