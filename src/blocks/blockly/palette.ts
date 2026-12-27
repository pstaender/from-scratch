import type * as Blockly from 'blockly/core';
import { i18n, t, tb } from '../../i18n';
import type { Project, Target } from '../../model/types';
import { CATEGORIES, EXTRAS, type CategoryId } from '../palette';
import { SPECS } from '../spec';
import { paletteCall, paletteState } from './convert';

type Item = Blockly.utils.toolbox.FlyoutItemInfo;

const ORDER: CategoryId[] = [
  'motion',
  'looks',
  'sound',
  'events',
  'control',
  'sensing',
  'operators',
  'variables',
  'myblocks',
];

export const BUTTONS = { variable: 'newVariable', list: 'newList', proc: 'newProc' } as const;

/** Everything on offer for the selected sprite, as a Blockly toolbox. */
export function buildPalette(project: Project, target: Target): Blockly.utils.toolbox.ToolboxInfo {
  const kind = target.isStage ? 'stage' : 'sprite';
  const owners = target.isStage ? [target] : [target, project.targets[0]!];
  const vars = owners.flatMap((o) => o.variables);
  const lists = owners.flatMap((o) => o.lists);
  const block = (op: string, fields?: Record<string, string>): Item =>
    ({ kind: 'block', ...paletteState(op, fields) }) as Item;
  const button = (text: string, key: string): Item => ({ kind: 'button', text, callbackkey: key }) as Item;
  const plain = (cat: CategoryId, fields?: Record<string, string>): Item[] =>
    SPECS.filter((s) => s.cat === cat && !s.hidden && (!s.only || s.only === kind)).map((s) =>
      block(s.op, s.op === 'sound_speak' && i18n.language === 'de' ? { LANGUAGE: 'German' } : fields),
    );

  const contents = (cat: CategoryId): Item[] => {
    if (cat === 'variables')
      return [
        button(t('Make a Variable'), BUTTONS.variable),
        ...vars.map((v) => block('data_variable', { VARIABLE: v.id })),
        ...(vars[0] ? plain('variables', { VARIABLE: vars[0].id }) : []),
        button(t('Make a List'), BUTTONS.list),
        ...lists.map((l) => block('data_list', { LIST: l.id })),
        ...(lists[0] ? plain('lists', { LIST: lists[0].id }) : []),
      ];
    if (cat === 'myblocks')
      return [
        button(t('Make a Block'), BUTTONS.proc),
        ...target.procs.map((p) => ({ kind: 'block', ...paletteCall(p) }) as Item),
      ];
    return plain(cat);
  };
  const cats = [...ORDER, ...EXTRAS.map((x) => x.id).filter((id) => project.extensions.includes(id))];
  return {
    kind: 'categoryToolbox',
    contents: cats.map((cat) => ({
      kind: 'category',
      name: tb(CATEGORIES[cat].name),
      categorystyle: cat,
      contents: contents(cat),
    })),
  } as Blockly.utils.toolbox.ToolboxInfo;
}
