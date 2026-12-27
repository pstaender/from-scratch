// Copies the icons we use out of Material Symbols (Apache 2.0) into src/ui/icon-paths.ts.
// Add a name below and run `npm run icons`. Browse: https://icon-sets.iconify.design/material-symbols/
import { readFileSync, writeFileSync } from 'node:fs';

const ICONS = {
  stop: 'stop', plus: 'add', trash: 'delete-outline', copy: 'content-copy-outline', paste: 'content-paste',
  undo: 'undo', redo: 'redo', upload: 'upload', download: 'download', shapes: 'category-outline', brush: 'brush-outline',
  eraser: 'ink-eraser-outline', fill: 'format-color-fill', text: 'title', line: 'diagonal-line', circle: 'circle-outline',
  rect: 'rectangle-outline', select: 'arrow-selector-tool-outline', reshape: 'polyline-outline', marquee: 'select',
  flip: 'flip', front: 'flip-to-front', back: 'flip-to-back', group: 'stack-group-outline', ungroup: 'ungroup',
  zoomIn: 'zoom-in', zoomOut: 'zoom-out', play: 'play-arrow', mic: 'mic-outline', sound: 'volume-up-outline',
  small: 'picture-in-picture-outline', large: 'rectangle-outline', full: 'fullscreen', shrink: 'fullscreen-exit',
  eye: 'visibility-outline', hide: 'visibility-off-outline', split: 'vertical-split-outline', blocks: 'code-blocks-outline',
  gradient: 'gradient', pixels: 'grid-view-outline',
  pen: 'edit-outline', mirror: 'align-justify-center', recolor: 'format-paint-outline', dither: 'background-dot-small', light: 'brightness-6-outline',
  picker: 'colorize-outline', move: 'open-with', swap: 'swap-horiz', grid: 'grid-on-outline', onion: 'layers-outline',
  turn: 'rotate-90-degrees-cw-outline', resize: 'aspect-ratio-outline', close: 'close', crop: 'crop', folder: 'folder-outline', cw: 'rotate-right', ccw: 'rotate-left', loop: 'repeat', settings: 'settings-outline',
};
const { icons } = JSON.parse(readFileSync('node_modules/@iconify-json/material-symbols/icons.json', 'utf8'));
const lines = Object.entries(ICONS).map(([ours, theirs]) => {
  const paths = [...(icons[theirs]?.body ?? '').matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  if (!paths.length) throw new Error(`Material Symbols has no icon "${theirs}"`);
  return `  ${ours}: '${paths.join('')}',`;
});
writeFileSync('src/ui/icon-paths.ts', `// Made by scripts/icons.mjs from Material Symbols (Google, Apache 2.0). Do not edit by hand.\nexport const ICON_PATHS = {\n${lines.join('\n')}\n} as const;\n`);
