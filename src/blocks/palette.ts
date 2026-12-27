import type { Text } from '../i18n';

/** From Scratch's own block palette. Change a category here and blocks, palette and monitors all follow. */
export type CategoryId =
  | 'motion'
  | 'looks'
  | 'sound'
  | 'events'
  | 'control'
  | 'sensing'
  | 'operators'
  | 'variables'
  | 'lists'
  | 'myblocks'
  | 'pen'
  | 'text';

export interface CategoryStyle {
  name: string;
  /** Block body. */
  primary: string;
  /** Dropdown menus nested in a block. */
  secondary: string;
  /** Outlines. */
  tertiary: string;
}

export const CATEGORIES: Record<CategoryId, CategoryStyle> = {
  motion: { name: 'Motion', primary: '#3d86e8', secondary: '#2f73cf', tertiary: '#245cab' },
  looks: { name: 'Looks', primary: '#8b62e6', secondary: '#7850d0', tertiary: '#613cb3' },
  sound: { name: 'Sound', primary: '#c257b4', secondary: '#ad459f', tertiary: '#8f3483' },
  events: { name: 'Events', primary: '#e0a800', secondary: '#c79400', tertiary: '#a37900' },
  control: { name: 'Control', primary: '#ee9420', secondary: '#d67f10', tertiary: '#b0680a' },
  sensing: { name: 'Sensing', primary: '#3ba3bf', secondary: '#2d8ea9', tertiary: '#21748b' },
  operators: { name: 'Operators', primary: '#4cae5b', secondary: '#3c9a4b', tertiary: '#2d7d3a' },
  variables: { name: 'Variables', primary: '#f27a2c', secondary: '#db661a', tertiary: '#b65110' },
  lists: { name: 'Lists', primary: '#e85d2f', secondary: '#d04b1f', tertiary: '#ab3a14' },
  myblocks: { name: 'My Blocks', primary: '#ec5a78', secondary: '#d64564', tertiary: '#b2324e' },
  pen: { name: 'Pen', primary: '#1fa384', secondary: '#158d71', tertiary: '#0d725b' },
  text: { name: 'Text', primary: '#64748b', secondary: '#526077', tertiary: '#3d485b' },
};

/** Categories a project shows only when they are switched on, in this order. */
export const EXTRAS: { id: CategoryId; hint: Text }[] = [
  { id: 'pen', hint: 'Pen blocks draw on the stage' },
  { id: 'text', hint: 'Text blocks write on the stage' },
];
