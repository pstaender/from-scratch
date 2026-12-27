import * as Blockly from 'blockly/core';
import { dataName, t, targetName, tb } from '../../i18n';
import type { MenuId } from '../spec';
import { isBuiltIn, menuOptions } from '../menus';
import { currentTarget, deleteData, renameData, set, useApp } from '../../store/store';
import { askText } from '../../ui/dialogs';
import type { Target } from '../../model/types';
import { decimalPoint } from '../../vm/values';

/** Whose blocks are being drawn, when it is not the sprite open in the editor. */
let drawn: Target | null = null;
export function withTarget(target: Target, draw: () => void): void {
  drawn = target;
  try {
    draw();
  } finally {
    drawn = null;
  }
}
const owner = (s: Parameters<typeof currentTarget>[0]): Target => drawn ?? currentTarget(s);

const RENAME = '\u0000rename';
const DELETE = '\u0000delete';
const NEW_MESSAGE = '\u0000new';

/** A dropdown that keeps values it does not know, such as the name of a deleted costume. */
class OpenDropdown extends Blockly.FieldDropdown {
  protected override doClassValidation_(value?: string): string | null {
    return value ?? null;
  }
  /** What the menu says when there is nothing to choose. */
  protected emptyText(): string {
    return t('Nothing here yet');
  }
  protected override showEditor_(e?: MouseEvent): void {
    const options = this.getOptions(false);
    if (options.length !== 1 || options[0]![1] !== '') return super.showEditor_(e);
    const block = this.getSourceBlock() as Blockly.BlockSvg;
    const colored = (block.isShadow() && block.getParent()) || block;
    const note = document.createElement('p');
    note.className = 'empty-menu';
    note.textContent = this.emptyText();
    Blockly.DropDownDiv.clearContent();
    Blockly.DropDownDiv.getContentDiv().append(note);
    Blockly.DropDownDiv.setColour(colored.getColour(), colored.getColourTertiary());
    Blockly.DropDownDiv.showPositionedByField(this as unknown as Blockly.Field);
  }
}

/** The first real entry, for menus whose default depends on the project. */
export function firstOption(menu: MenuId): string {
  const s = useApp.getState();
  return menuOptions(menu, s.project, owner(s))[0] ?? '';
}

/** The stage is always "Stage" in the blocks, but shown with the name it was given. */
const label = (menu: MenuId, entry: string): string =>
  !isBuiltIn(menu, entry) ? entry : entry === 'Stage' ? targetName(useApp.getState().project.targets[0]!) : tb(entry);

export class FieldMenu extends OpenDropdown {
  constructor(
    private readonly menu: MenuId,
    value: string,
  ) {
    super(function (this: Blockly.FieldDropdown): Blockly.MenuOption[] {
      const s = useApp.getState();
      const names = menuOptions(menu, s.project, owner(s));
      const now = this.getValue?.() ?? null;
      if (now && !names.includes(now)) names.unshift(now);
      const options: Blockly.MenuOption[] = names.map((n) => [label(menu, n) || ' ', n]);
      if (menu === 'broadcast') options.push([t('New message…'), NEW_MESSAGE]);
      return options.length ? options : [[' ', '']];
    });
    this.setValue(value || firstOption(menu));
    this.setValidator((v) => {
      if (v !== NEW_MESSAGE) return v;
      void askText(t('New message'), t('Message name'), '').then((name) => name && this.setValue(name));
      return null;
    });
  }
  protected override emptyText(): string {
    return this.menu === 'sound' ? t('No sounds yet') : super.emptyText();
  }
}

export class FieldData extends OpenDropdown {
  constructor(dataKind: 'variables' | 'lists') {
    super(function (this: Blockly.FieldDropdown): Blockly.MenuOption[] {
      const s = useApp.getState();
      const target = owner(s);
      const owners = target.isStage ? [target] : [target, s.project.targets[0]!];
      const items = owners
        .flatMap((o): { id: string; name: string }[] => o[dataKind])
        .map((v): Blockly.MenuOption => [dataName(v.name) || ' ', v.id]);
      const now = this.getValue?.();
      if (now && !items.some((i) => i[1] === now)) items.unshift([t('(missing)'), now]);
      if (!items.length) return [[' ', '']];
      const isList = dataKind === 'lists';
      return [
        ...items,
        'separator',
        [t(isList ? 'Rename list…' : 'Rename variable…'), RENAME],
        [t(isList ? 'Delete list' : 'Delete variable'), DELETE],
      ];
    });
    this.setValidator((v) => {
      const id = this.getValue() ?? '';
      if (v === RENAME) {
        const old = this.getText();
        void askText(t('Rename'), t('New name'), old).then((name) => {
          const error = name && name !== old ? renameData(dataKind, id, name) : null;
          if (error) set({ notice: error });
        });
        return null;
      }
      if (v === DELETE) {
        // Let the menu close first; deleting reloads the workspace.
        setTimeout(() => deleteData(id));
        return null;
      }
      return v;
    });
  }
}

/** Number slot: only lets number characters in, takes a decimal comma, and may be left blank. */
export class FieldNumberText extends Blockly.FieldTextInput {
  constructor(value: string) {
    super(value, (v: string) => decimalPoint(v).replace(/[^\d.eE+-]/g, ''));
  }
}

/** Stands for a line break, as text in a block has only one line. */
const BREAK = '↵';

/** Text slot. Several lines can be pasted; each break shows as a sign, which can be deleted like a letter. */
export class FieldLines extends Blockly.FieldTextInput {
  protected override getEditorText_(value: unknown): string {
    return String(value ?? '').replaceAll('\n', BREAK);
  }
  protected override getValueFromEditorText_(text: string): string {
    return text.replaceAll(BREAK, '\n');
  }
  protected override getText_(): string {
    return super.getText_() ?? this.getEditorText_(this.getValue());
  }
  protected override bindInputEvents_(input: HTMLElement): void {
    super.bindInputEvents_(input);
    // The input goes away with the editor, and this listener with it.
    if (input instanceof HTMLInputElement) input.addEventListener('paste', pasteLines);
  }
}

/** Browsers drop line breaks in fields of one line. */
function pasteLines(e: ClipboardEvent): void {
  const input = e.currentTarget as HTMLInputElement;
  const text = e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n') ?? '';
  // Copying a whole line often brings its end along.
  const lines = text.replace(/\n+$/, '');
  if (!lines.includes('\n')) return;
  e.preventDefault();
  input.setRangeText(lines.replaceAll('\n', BREAK), input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
}
