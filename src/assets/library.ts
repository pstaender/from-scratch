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

const robot = (name: string, legs: string, arms: string): Art => ({
  name,
  width: 96,
  height: 112,
  body: `${legs}${arms}
<line x1="48" y1="20" x2="48" y2="8" stroke="#1d3b3a" stroke-width="4" stroke-linecap="round"/><circle cx="48" cy="7" r="6" fill="#ff7a59"/>
<rect x="18" y="18" width="60" height="44" rx="16" fill="#58b6a9" stroke="#1d3b3a" stroke-width="4"/>
<rect x="26" y="27" width="44" height="24" rx="11" fill="#1d3b3a"/><circle cx="38" cy="39" r="5" fill="#ffe08a"/><circle cx="58" cy="39" r="5" fill="#ffe08a"/>
<rect x="28" y="62" width="40" height="30" rx="10" fill="#f4ede0" stroke="#1d3b3a" stroke-width="4"/><rect x="39" y="71" width="18" height="10" rx="4" fill="#ff7a59"/>`,
});
const limb = (d: string) =>
  `<path d="${d}" fill="none" stroke="#1d3b3a" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`;

const ROBOT_COSTUMES: Art[] = [
  robot('bolt-a', limb('M40 90V106H34') + limb('M57 90V106H51'), limb('M30 70L16 80') + limb('M66 70L80 80')),
  robot('bolt-b', limb('M40 90L30 104H24') + limb('M57 90L68 104H62'), limb('M30 70L14 66') + limb('M66 70L82 88')),
];

const kite = (name: string, tail: string): Art => ({
  name,
  width: 100,
  height: 90,
  body: `<path d="M8 12L66 6L58 62Z" fill="#f2c14e" stroke="#7a4b1e" stroke-width="4" stroke-linejoin="round"/><path d="M8 12L58 62L52 28Z" fill="#e4572e"/><path d="${tail}" fill="none" stroke="#7a4b1e" stroke-width="4" stroke-linecap="round"/>`,
});

/** What a new project starts with. */
export const DEFAULT_COSTUMES = ROBBI_COSTUMES;

export const SPRITE_LIBRARY: SpriteArt[] = [
  { name: 'Robbi', costumes: ROBBI_COSTUMES },
  { name: 'Bolt', costumes: ROBOT_COSTUMES },
  {
    name: 'Kite',
    costumes: [
      kite('kite-a', 'M58 62C70 66 62 78 76 80S90 84 94 78'),
      kite('kite-b', 'M58 62C62 74 74 66 78 76S92 74 96 84'),
    ],
  },
  {
    name: 'Marble',
    costumes: [
      ['marble-blue', '#3a86c8', '#8fd0f0'],
      ['marble-red', '#d1495b', '#f7a6a0'],
      ['marble-green', '#3f8f5b', '#a6dba0'],
    ].map(([name, a, b]) => ({
      name: name!,
      width: 48,
      height: 48,
      body: `<circle cx="24" cy="24" r="22" fill="${a}"/><path d="M8 28C16 14 30 38 42 20" fill="none" stroke="${b}" stroke-width="6" stroke-linecap="round"/><circle cx="17" cy="14" r="4" fill="#fff" fill-opacity=".8"/>`,
    })),
  },
  {
    name: 'Submarine',
    costumes: [
      {
        name: 'submarine',
        width: 120,
        height: 76,
        body: '<path d="M54 22V8H68" fill="none" stroke="#33415c" stroke-width="6" stroke-linecap="round"/><rect x="42" y="20" width="32" height="18" rx="6" fill="#d99a2b"/><ellipse cx="60" cy="50" rx="48" ry="22" fill="#f2b541"/><path d="M10 34L22 50L10 66Z" fill="#33415c"/><circle cx="46" cy="50" r="8" fill="#bfe6f2" stroke="#33415c" stroke-width="4"/><circle cx="74" cy="50" r="8" fill="#bfe6f2" stroke="#33415c" stroke-width="4"/>',
      },
    ],
  },
  {
    name: 'Cactus',
    costumes: [
      {
        name: 'cactus',
        width: 80,
        height: 104,
        body: '<path d="M40 78V20M40 56H18V36M40 46H62V28" fill="none" stroke="#4f9d69" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 76H60L54 102H26Z" fill="#c8553d"/><circle cx="40" cy="12" r="6" fill="#f28fb0"/>',
      },
    ],
  },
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
  {
    name: 'Button',
    costumes: [
      ['button-up', '#2f8f83', 0],
      ['button-down', '#24726a', 3],
    ].map(([name, fill, y]) => ({
      name: name as string,
      width: 110,
      height: 48,
      body: `<rect x="2" y="6" width="106" height="40" rx="20" fill="#174a45"/><rect x="2" y="${2 + (y as number)}" width="106" height="38" rx="19" fill="${fill}"/>`,
    })),
  },
];

const backdrop = (name: string, body: string): Art => ({ name, width: STAGE_W, height: STAGE_H, body });
const dots = (count: number, color: string) =>
  Array.from(
    { length: count },
    (_, i) => `<circle cx="${(i * 137) % 480}" cy="${(i * 71) % 250}" r="${1 + (i % 3) * 0.7}" fill="${color}"/>`,
  ).join('');

export const DEFAULT_BACKDROP: Art = backdrop(
  'backdrop1',
  `<rect width="${STAGE_W}" height="${STAGE_H}" fill="#ffffff"/>`,
);

export const BACKDROP_LIBRARY: Art[] = [
  DEFAULT_BACKDROP,
  backdrop(
    'Dunes',
    '<rect width="480" height="360" fill="#fbe3bd"/><circle cx="370" cy="90" r="38" fill="#f28f5c"/><path d="M0 240Q120 170 260 230T480 200V360H0Z" fill="#e8b36a"/><path d="M0 300Q160 230 300 290T480 270V360H0Z" fill="#cf8d4a"/>',
  ),
  backdrop(
    'Night Hills',
    `<rect width="480" height="360" fill="#1b2347"/>${dots(46, '#f4ede0')}<circle cx="90" cy="80" r="26" fill="#f6e7b0"/><path d="M0 270L110 190L210 265L320 175L480 275V360H0Z" fill="#2c3a6b"/><path d="M0 315Q240 260 480 315V360H0Z" fill="#17203f"/>`,
  ),
  backdrop(
    'Reef',
    '<rect width="480" height="360" fill="#2a8fa8"/><path d="M0 0H480V70Q360 110 240 70T0 70Z" fill="#48b3c4"/><path d="M0 310Q120 280 240 310T480 305V360H0Z" fill="#e6cf9a"/><path d="M70 315V240M70 280L45 255M70 270L95 245" stroke="#f07a6a" stroke-width="12" stroke-linecap="round"/><path d="M400 312C380 280 420 260 400 225" stroke="#2f7d5b" stroke-width="10" fill="none" stroke-linecap="round"/>',
  ),
  backdrop(
    'Graph Paper',
    `<rect width="480" height="360" fill="#fdfcf8"/><path d="${Array.from({ length: 23 }, (_, i) => `M${(i + 1) * 20} 0V360`).join('')}${Array.from({ length: 17 }, (_, i) => `M0 ${(i + 1) * 20}H480`).join('')}" stroke="#d5e2ea"/><path d="M240 0V360M0 180H480" stroke="#7a99ab" stroke-width="2"/>`,
  ),
  backdrop(
    'Workshop',
    '<rect width="480" height="360" fill="#e9dcc6"/><rect y="270" width="480" height="90" fill="#a9744f"/><rect x="40" y="60" width="150" height="100" rx="8" fill="#9fd0d6" stroke="#7a5230" stroke-width="8"/><path d="M115 60V160" stroke="#7a5230" stroke-width="6"/><rect x="270" y="110" width="170" height="10" fill="#7a5230"/><rect x="290" y="70" width="26" height="40" fill="#e4572e"/><rect x="322" y="80" width="22" height="30" fill="#f2c14e"/><rect x="350" y="64" width="30" height="46" fill="#2f8f83"/>',
  ),
];
