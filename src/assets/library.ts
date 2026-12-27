import { STAGE_H, STAGE_W, uid, type Costume } from '../model/types';
import { ROBBI_COSTUMES } from './robbi';

/** From Scratch's own artwork. Every picture here was drawn for this project. */
export interface Art {
  name: string;
  width: number;
  height: number;
  body: string;
}
export interface SpriteArt {
  name: string;
  costumes: Art[];
}

export const artSvg = (a: Art): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${a.width}" height="${a.height}" viewBox="0 0 ${a.width} ${a.height}">${a.body}</svg>`;

export const spriteCostume = (a: Art): Costume => ({
  id: uid(),
  name: a.name,
  format: 'svg',
  data: artSvg(a),
  width: a.width,
  height: a.height,
  cx: a.width / 2,
  cy: a.height / 2,
});

/** What a new project starts with. */
export const DEFAULT_COSTUMES = ROBBI_COSTUMES;

export const SPRITE_LIBRARY: SpriteArt[] = [
  { name: 'Robbi', costumes: ROBBI_COSTUMES },
  {
    name: 'Gem',
    costumes: [
      {
        name: 'gem',
        width: 64,
        height: 56,
        body: '<path d="M14 4H50L62 22L32 54L2 22Z" fill="#7a5cd6"/><path d="M14 4L22 22H2ZM50 4L42 22H62Z" fill="#a78bf0"/><path d="M22 22H42L32 54Z" fill="#c9b8fa"/>',
      },
    ],
  },
];

const backdrop = (name: string, body: string): Art => ({ name, width: STAGE_W, height: STAGE_H, body });

export const DEFAULT_BACKDROP: Art = backdrop('Plain', `<rect width="${STAGE_W}" height="${STAGE_H}" fill="#ffffff"/>`);

export const GRADIENTS = ['down', 'right', 'diagonal', 'center'] as const;
export type Gradient = (typeof GRADIENTS)[number];
/** One colour, or two that run into each other. */
export function colorBackdrop(from: string, gradient?: { to: string; direction: Gradient }): Art {
  const area = (fill: string) => `<rect width="${STAGE_W}" height="${STAGE_H}" fill="${fill}"/>`;
  if (!gradient) return backdrop('Color', area(from));
  const [w, h] = [STAGE_W, STAGE_H];
  const line = {
    down: `x1="0" y1="0" x2="0" y2="${h}"`,
    right: `x1="0" y1="0" x2="${w}" y2="0"`,
    diagonal: `x1="0" y1="0" x2="${w}" y2="${h}"`,
    center: `cx="${w / 2}" cy="${h / 2}" r="${Math.hypot(w, h) / 2}"`,
  }[gradient.direction];
  const tag = gradient.direction === 'center' ? 'radialGradient' : 'linearGradient';
  return backdrop(
    'Gradient',
    `<defs><${tag} id="g" gradientUnits="userSpaceOnUse" ${line}><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${gradient.to}"/></${tag}></defs>${area('url(#g)')}`,
  );
}

export const BACKDROP_LIBRARY: Art[] = [
  DEFAULT_BACKDROP,
  backdrop(
    'Graph Paper',
    `<rect width="480" height="360" fill="#fdfcf8"/><path d="${Array.from({ length: 23 }, (_, i) => `M${(i + 1) * 20} 0V360`).join('')}${Array.from({ length: 17 }, (_, i) => `M0 ${(i + 1) * 20}H480`).join('')}" stroke="#d5e2ea"/><path d="M240 0V360M0 180H480" stroke="#7a99ab" stroke-width="2"/>`,
  ),
];
