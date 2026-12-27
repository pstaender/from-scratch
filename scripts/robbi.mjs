// Cuts sprite.svg, five poses side by side, into the costumes of Robbi: src/assets/robbi.ts.
// Run `npm run robbi` after changing the picture.
import { readFileSync, writeFileSync } from 'node:fs';

const NAMES = ['robbi-stand', 'robbi-walk-a', 'robbi-walk-b', 'robbi-point', 'robbi-wave'];
const SCALE = 0.18;
const [TOP, BOTTOM] = [30, 656];
const HALF = 267;

const paths = [...readFileSync('sprite.svg', 'utf8').matchAll(/<path ([^>]*?)\/?>/g)].map(([, attributes]) => {
  const a = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (/[^MLCZ\d\s.,-]/.test(a.d)) throw new Error('Only absolute M, L, C and Z are understood');
  const xs = [...a.d.matchAll(/(-?[\d.]+)[\s,]+-?[\d.]+/g)].map((m) => Number(m[1]));
  return { ...a, from: Math.min(...xs), to: Math.max(...xs) };
});

// Poses are separated by empty columns.
const poses = [];
for (const p of [...paths].sort((a, b) => a.from - b.from)) {
  const last = poses.at(-1);
  if (last && p.from <= last.to) last.to = Math.max(last.to, p.to);
  else poses.push({ from: p.from, to: p.to });
}
if (poses.length !== NAMES.length) throw new Error(`Found ${poses.length} poses instead of ${NAMES.length}`);

const round = (n) => String(Math.round(n * 100) / 100);
const art = poses.map((pose, i) => {
  const mine = paths.filter((p) => p.from >= pose.from && p.to <= pose.to);
  // Lined up on the head, the widest white shape, so walking does not jitter.
  const head = mine.filter((p) => p.fill === '#faf9fa').sort((a, b) => b.to - b.from - (a.to - a.from))[0];
  const left = (head.from + head.to) / 2 - HALF;
  const body = mine.map(({ d, from: _, to: __, ...rest }) => {
    if (rest['stroke-width']) rest['stroke-width'] = round(rest['stroke-width'] * SCALE);
    // Nearly opaque edges are left over from tracing the picture.
    if (Number(rest['fill-opacity']) > 0.95) delete rest['fill-opacity'];
    const moved = d.replace(/(-?[\d.]+)[\s,]+(-?[\d.]+)/g, (_all, x, y) => `${round((x - left) * SCALE)} ${round((y - TOP) * SCALE)}`);
    return `<path ${Object.entries(rest).map(([k, v]) => `${k}="${v}"`).join(' ')} d="${moved}"/>`;
  });
  return { name: NAMES[i], width: Math.round(2 * HALF * SCALE), height: Math.round((BOTTOM - TOP) * SCALE), body: body.join('') };
});
writeFileSync(
  'src/assets/robbi.ts',
  `// Made by scripts/robbi.mjs from sprite.svg. Do not edit by hand.\nimport type { Art } from './library';\n\nexport const ROBBI_COSTUMES: Art[] = [\n${art
    .map((a) => `  {\n    name: '${a.name}',\n    width: ${a.width},\n    height: ${a.height},\n    body: '${a.body}',\n  },`)
    .join('\n')}\n];\n`,
);
