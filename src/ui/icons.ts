/** Small drawings used inside blocks, as data URLs. */
const url = (body: string, w = 24, h = 24) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 24">${body}</svg>`)}`;
const arrow = (d: string) => url(`<path d="${d}" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`);

export const BLOCK_ICONS: Record<string, { src: string; alt: string }> = {
  flag: { src: url('<path d="M6 21V4" stroke="#1d3b3a" stroke-width="2.6" stroke-linecap="round"/><path d="M6.5 4.5H19L15.5 9L19 13.5H6.5Z" fill="#2f9e62" stroke="#1d3b3a" stroke-width="1.6" stroke-linejoin="round"/>'), alt: 'flag' },
  cw: { src: arrow('M5 13a7 7 0 1 1 3 5.7M19.5 5.5l-.6 5-4.8-1.4'), alt: 'clockwise' },
  ccw: { src: arrow('M19 13a7 7 0 1 0-3 5.7M4.500 5.500l.6 5 4.800-1.400'), alt: 'anticlockwise' },
  loop: { src: arrow('M6 18h9a4 4 0 0 0 4-4V7M15.500 10L19 6.500l3.500 3.500'), alt: '' },
};
