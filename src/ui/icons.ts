import { ICON_PATHS } from './icon-paths';

/** Icons used inside blocks, as data URLs. */
const icon = (name: 'flag' | 'cw' | 'ccw' | 'loop', color: string, alt: string) => ({
  src: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="${color}" d="${ICON_PATHS[name]}"/></svg>`)}`,
  alt,
});

export const BLOCK_ICONS: Record<string, { src: string; alt: string }> = {
  flag: icon('flag', '#1f7a48', 'flag'),
  cw: icon('cw', '#fff', 'clockwise'),
  ccw: icon('ccw', '#fff', 'anticlockwise'),
  loop: icon('loop', '#fff', ''),
};
