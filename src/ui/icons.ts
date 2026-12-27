import { ICON_PATHS } from './icon-paths';

const url = (svg: string): string => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Scratch's own icons, from scratch-gui v3.6.18 (BSD 3-Clause, see public/licenses/scratch-gui.txt). */
export const GREEN_FLAG = url(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16.63" height="17.5" viewBox="0 0 16.63 17.5"><g fill="#4cbf56" stroke="#45993d" stroke-linecap="round" stroke-linejoin="round"><path d="M.75,2A6.44,6.44,0,0,1,8.44,2h0a6.44,6.44,0,0,0,7.69,0V12.4a6.44,6.44,0,0,1-7.69,0h0a6.44,6.44,0,0,0-7.69,0"/><path stroke-width="1.5" d="M.75 16.75v-16"/></g></svg>',
);
export const STOP_ALL = url(
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><polygon fill="#EC5959" stroke="#B84848" stroke-linejoin="round" points="4.3,0.5 9.7,0.5 13.5,4.3 13.5,9.7 9.7,13.5 4.3,13.5 0.5,9.7 0.5,4.3"/></svg>',
);

/** Icons used inside blocks, as data URLs. */
const icon = (name: 'cw' | 'ccw' | 'loop', alt: string) => ({
  src: url(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="#fff" d="${ICON_PATHS[name]}"/></svg>`,
  ),
  alt,
});

export const BLOCK_ICONS: Record<string, { src: string; alt: string }> = {
  flag: { src: GREEN_FLAG, alt: 'flag' },
  cw: icon('cw', 'clockwise'),
  ccw: icon('ccw', 'anticlockwise'),
  loop: icon('loop', ''),
};
