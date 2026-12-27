// Cuts sprite.svg, five poses side by side, into the costumes of Robbi: src/assets/robbi.ts.
// Run `npm run robbi` after changing the picture.
import { readFileSync, writeFileSync } from 'node:fs';
import paper from 'paper/dist/paper-core.js';

/** In the order of the picture. */
const NAMES = ['robbi-stand', 'robbi-walk-a', 'robbi-walk-b', 'robbi-point', 'robbi-wave'];
/** In the order of the costumes; the first one is the default. */
const ORDER = ['robbi-walk-a', 'robbi-walk-b', 'robbi-point', 'robbi-wave', 'robbi-stand'];
const SCALE = 0.18;
const [TOP, BOTTOM] = [30, 656];
const HALF = 267;

/** Below this line in the picture there is only body, above it only head. */
const JAW = 358;
const xRange = (d) => {
  const xs = [...d.matchAll(/(-?[\d.]+)[\s,]+-?[\d.]+/g)].map((m) => Number(m[1]));
  return { from: Math.min(...xs), to: Math.max(...xs) };
};
const lowest = (p) => Math.max(...[...p.d.matchAll(/-?[\d.]+[\s,]+(-?[\d.]+)/g)].map((m) => Number(m[1])));

const paths = [...readFileSync('sprite.svg', 'utf8').matchAll(/<path ([^>]*?)\/?>/g)].map(([, attributes]) => {
  const a = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (/[^MLCZ\d\s.,-]/.test(a.d)) throw new Error('Only absolute M, L, C and Z are understood');
  return { ...a, ...xRange(a.d) };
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
const shapes = Object.fromEntries(poses.map((pose, i) => [NAMES[i], paths.filter((p) => p.from >= pose.from && p.to <= pose.to)]));

/** Path data from paper.js, with absolute M, C and Z only. */
const absolute = (shape) =>
  (shape.children ?? [shape])
    .map(({ curves }) => {
      const at = (p) => `${p.x} ${p.y}`;
      return `M${at(curves[0].point1)}${curves.map((c) => `C${at(c.point1.add(c.handle1))} ${at(c.point2.add(c.handle2))} ${at(c.point2)}`).join('')}Z`;
    })
    .join('');

/** Puts one pose's head on another's body. The dark outline is one shape for both, so it is cut at the jaw. */
function withHead(body, other) {
  const isHead = (p) => lowest(p) < JAW;
  // The antenna highlight is the same in both, which tells how far apart the heads are.
  const highlight = (pose) => pose.find((p) => p.fill === '#fdedba').from;
  const dx = highlight(body) - highlight(other);
  const move = (d) => d.replace(/(-?[\d.]+)([\s,]+-?[\d.]+)/g, (_, x, y) => `${Number(x) + dx}${y}`);
  paper.setup(new paper.Size(1, 1));
  const [outline, otherOutline] = [body, other].map((pose) => pose.find((p) => p.fill === '#02162a' && !isHead(p)));
  const below = new paper.Path.Rectangle([-5000, JAW], [10000, 5000]);
  const above = new paper.Path.Rectangle([-5000, JAW - 5000], [10000, 5000]);
  const joined = new paper.CompoundPath(outline.d).intersect(below).unite(new paper.CompoundPath(move(otherOutline.d)).intersect(above));
  const d = absolute(joined);
  return [
    { ...outline, d, ...xRange(d) },
    ...other.filter(isHead).map((p) => ({ ...p, d: move(p.d), from: p.from + dx, to: p.to + dx })),
    ...body.filter((p) => p !== outline && !isHead(p)),
  ];
}
// In the picture only one of the two steps shows the far ear, which would blink while walking.
shapes['robbi-walk-a'] = withHead(shapes['robbi-walk-a'], shapes['robbi-walk-b']);

const art = ORDER.map((name) => {
  const mine = shapes[name];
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
  return { name, width: Math.round(2 * HALF * SCALE), height: Math.round((BOTTOM - TOP) * SCALE), body: body.join('') };
});
writeFileSync(
  'src/assets/robbi.ts',
  `// Made by scripts/robbi.mjs from sprite.svg. Do not edit by hand.\nimport type { Art } from './library';\n\nexport const ROBBI_COSTUMES: Art[] = [\n${art
    .map((a) => `  {\n    name: '${a.name}',\n    width: ${a.width},\n    height: ${a.height},\n    body: '${a.body}',\n  },`)
    .join('\n')}\n];\n`,
);
