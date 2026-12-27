import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Text } from '../i18n';
import { uid, type Costume } from '../model/types';
import { addCostume, useTarget, vm } from '../store/store';
import { openDialog } from '../ui/dialogs';
import { Icon, IconButton, type IconName } from '../ui/Icon';
import { costumeImage } from '../vm/images';
import { BACKDROP_SIZES, SPRITE_SIZES, artOf, gridCanvas, pictureOf, resized, type Art } from './pixel-art';
import {
  clear,
  colorAt,
  colorsOf,
  copyGrid,
  cut,
  dab,
  ellipse,
  emptyGrid,
  hexColor,
  inside,
  lighten,
  line,
  mirrorX,
  mirrorY,
  packColor,
  put,
  recolor,
  rectangle,
  region,
  turn,
  type Area,
  type Grid,
} from './pixels';
import {
  ColorPick,
  History,
  NONE,
  ToolColumn,
  UndoButtons,
  samePicture,
  useShortcuts,
  type EditorProps,
  type Picture,
} from './shared';
import { usePinchZoom } from '../ui/pinch';
import { ZOOM, Zoom } from './VectorEditor';

type Tool =
  | 'pen'
  | 'mirror'
  | 'eraser'
  | 'fill'
  | 'recolor'
  | 'line'
  | 'rect'
  | 'circle'
  | 'dither'
  | 'light'
  | 'picker'
  | 'marquee'
  | 'move';
const TOOLS: [Tool, IconName, Text, string][] = [
  ['pen', 'pen', 'Pen', 'P'],
  ['mirror', 'mirror', 'Mirror pen', 'V'],
  ['eraser', 'eraser', 'Eraser', 'E'],
  ['fill', 'fill', 'Fill', 'B'],
  ['recolor', 'recolor', 'Replace a color everywhere', 'A'],
  ['line', 'line', 'Line', 'L'],
  ['rect', 'rect', 'Rectangle', 'R'],
  ['circle', 'circle', 'Circle', 'C'],
  ['dither', 'dither', 'Checkered pen', 'T'],
  ['light', 'light', 'Lighten (right button: darken)', 'U'],
  ['picker', 'picker', 'Pick a color', 'O'],
  ['marquee', 'marquee', 'Select', 'S'],
  ['move', 'move', 'Move', 'M'],
];
/** Tools that leave a trail; the others draw one shape from start to end. */
const TRAIL = new Set<Tool>(['pen', 'mirror', 'eraser', 'dither', 'light']);
const SHAPES = { line, rect: rectangle, circle: ellipse };

const PALETTES: [Text, string[]][] = [
  [
    'Bright colors',
    '000000 1d2b53 7e2553 008751 ab5236 5f574f c2c3c7 fff1e8 ff004d ffa300 ffec27 00e436 29adff 83769c ff77a8 ffccaa'.split(
      ' ',
    ),
  ],
  [
    'Natural colors',
    '000000 222034 45283c 663931 8f563b df7126 d9a066 eec39a fbf236 99e550 6abe30 37946e 4b692f 524b24 323c39 3f3f74 306082 5b6ee1 639bff 5fcde4 cbdbfc ffffff 9badb7 847e87 696a6a 595652 76428a ac3232 d95763 d77bba 8f974a 8a6f30'.split(
      ' ',
    ),
  ],
];

/** Remembered while moving between pictures. */
let last = { tool: 'pen' as Tool, first: '#000000', second: NONE, size: 1, grid: true, onion: false, fps: 8 };
/** What was copied; it can be put into any other picture. */
let clipboard: Grid | null = null;

const pack = (c: string) => (c === NONE ? 0 : packColor(c));
const unpack = (c: number) => (c ? hexColor(c) : NONE);

export function PixelEditor({ costume, onChange }: EditorProps) {
  const { t } = useTranslation();
  const target = useTarget();
  const [state, setState] = useState(last);
  const change = (p: Partial<typeof last>) => setState((s) => (last = { ...s, ...p }));
  const { tool, first, second, size } = state;
  const [art, setArt] = useState<Art | null>(null);
  /** What is on the board during a stroke. */
  const [draft, setDraft] = useState<Grid | null>(null);
  const [selection, setSelection] = useState<Area | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [room, setRoom] = useState({ w: 400, h: 400 });
  const known = useRef<Picture | null>(null);
  const history = useRef(new History<Art>(80));
  const wrap = useRef<HTMLDivElement>(null);
  usePinchZoom(wrap, zoom, setZoom, ZOOM);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The selected piece lifted off the picture, so that moving it on does not take along what it covers. */
  const lifted = useRef<{ under: Grid; piece: Grid } | null>(null);
  const stroke = useRef<{
    from: { x: number; y: number };
    at: { x: number; y: number };
    second: boolean;
    base: Grid;
    now: Grid;

    area: Area | null;
  } | null>(null);

  useEffect(() => {
    if (samePicture(known.current, costume)) return;
    known.current = costume;
    let live = true;
    void artOf(costume).then((a) => {
      if (!live) return;
      history.current.reset(a);
      lifted.current = null;
      setSelection(null);
      setDraft(null);
      setArt(a);
    });
    return () => {
      live = false;
    };
  }, [costume.data, costume.width, costume.height, costume.cx, costume.cy]);

  useEffect(() => {
    // With the scrollbars, or the picture would change its size when they appear.
    const measure = () => wrap.current && setRoom({ w: wrap.current.offsetWidth, h: wrap.current.offsetHeight });
    const watch = new ResizeObserver(measure);
    watch.observe(wrap.current!);
    measure();
    return () => watch.disconnect();
  }, []);

  const shown = draft ?? art?.grid;
  useEffect(() => {
    const c = canvas.current;
    if (!c || !shown) return;
    // Setting the size clears it.
    c.width = shown.w;
    c.height = shown.h;
    c.getContext('2d')!.drawImage(gridCanvas(shown), 0, 0);
  }, [shown]);

  const show = (a: Art) => {
    const p = pictureOf(a);
    known.current = p;
    setArt(a);
    setDraft(null);
    onChange(p);
  };
  const commit = (a: Art) => {
    history.current.push(a);
    show(a);
  };
  const keep = (grid: Grid) => art && commit({ ...art, grid });
  const drop = () => {
    lifted.current = null;
    setSelection(null);
  };
  const pickTool = (x: Tool) => {
    if (x !== 'move' && x !== 'marquee') drop();
    change({ tool: x });
  };
  const travel = (by: number) => {
    if (stroke.current) return;
    const a = history.current.go(by);
    if (!a) return;
    drop();
    show(a);
  };

  // ---- drawing ----

  const cell = art ? Math.max(0.5, Math.min((room.w - 24) / art.grid.w, (room.h - 24) / art.grid.h)) * zoom : 1;
  const point = (e: ReactPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: Math.floor((e.clientX - r.left) / cell), y: Math.floor((e.clientY - r.top) / cell) };
  };
  const pick = (grid: Grid, p: { x: number; y: number }, other: boolean) => {
    if (inside(grid, p.x, p.y)) change({ [other ? 'second' : 'first']: unpack(colorAt(grid, p.x, p.y)) });
  };
  const trail = (s: NonNullable<typeof stroke.current>, to: { x: number; y: number }) => {
    const { now, base } = s;
    const [mine, other] = s.second ? [pack(second), pack(first)] : [pack(first), pack(second)];
    const plot = (x: number, y: number) => {
      if (!inside(now, x, y)) return;
      const i = y * now.w + x;
      if (tool === 'eraser') now.px[i] = 0;
      else if (tool === 'dither') now.px[i] = (x + y) % 2 ? other : mine;
      else if (tool === 'light') now.px[i] = lighten(base.px[i]!, s.second ? -0.12 : 0.12);
      else now.px[i] = mine;
    };
    line(s.at.x, s.at.y, to.x, to.y, (x, y) =>
      dab(x, y, size, (a, b) => {
        plot(a, b);
        if (tool === 'mirror') plot(now.w - 1 - a, b);
      }),
    );
    s.at = to;
    setDraft(copyGrid(now));
  };

  const down = (e: ReactPointerEvent) => {
    if (!art || stroke.current || (e.button !== 0 && e.button !== 2)) return;
    const p = point(e);
    const other = e.button === 2 || (e.ctrlKey && e.button === 0);
    if (tool === 'picker' || e.altKey) return pick(art.grid, p, other);
    if (tool === 'fill' || tool === 'recolor') {
      if (!inside(art.grid, p.x, p.y)) return;
      const color = pack(other ? second : first);
      const from = colorAt(art.grid, p.x, p.y);
      if (from === color) return;
      lifted.current = null;
      if (tool === 'recolor') return void keep(recolor(art.grid, from, color));
      const grid = copyGrid(art.grid);
      region(art.grid, p.x, p.y, (x, y) => (grid.px[y * grid.w + x] = color));
      return void keep(grid);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const s = selection;
    const grabs = s && p.x >= s.x && p.y >= s.y && p.x < s.x + s.w && p.y < s.y + s.h;
    if (tool === 'marquee' && !grabs) drop();
    stroke.current = {
      from: p,
      at: p,
      second: other,
      base: art.grid,
      now: copyGrid(art.grid),

      area: grabs || tool === 'move' ? s : null,
    };
    if (tool === 'move' || (tool === 'marquee' && grabs)) {
      const all = { x: 0, y: 0, w: art.grid.w, h: art.grid.h };
      if (!s) lifted.current = { under: emptyGrid(all.w, all.h), piece: art.grid };
      else lifted.current ??= { under: clear(art.grid, s), piece: cut(art.grid, s) };
    } else if (tool !== 'marquee') lifted.current = null;
    if (TRAIL.has(tool)) trail(stroke.current, p);
    else if (tool in SHAPES) drag(p, e.shiftKey);
  };
  const drag = (p: { x: number; y: number }, straight: boolean) => {
    const s = stroke.current!;
    if (TRAIL.has(tool)) return trail(s, p);
    if (tool === 'move' || s.area) {
      const [x, y] = [(s.area?.x ?? 0) + p.x - s.from.x, (s.area?.y ?? 0) + p.y - s.from.y];
      const { under, piece } = lifted.current!;
      s.now = put(under, piece, x, y);
      s.at = p;
      if (s.area) setSelection({ ...s.area, x, y });
      return setDraft(s.now);
    }
    if (tool === 'marquee') {
      const clampTo = (v: number, max: number) => Math.max(0, Math.min(max - 1, v));
      const [ax, bx] = [clampTo(s.from.x, s.base.w), clampTo(p.x, s.base.w)];
      const [ay, by] = [clampTo(s.from.y, s.base.h), clampTo(p.y, s.base.h)];
      s.at = p;
      const area = { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx) + 1, h: Math.abs(ay - by) + 1 };
      return setSelection(area);
    }
    let [dx, dy] = [p.x - s.from.x, p.y - s.from.y];
    if (straight) {
      const long = Math.max(Math.abs(dx), Math.abs(dy));
      // Lines snap to eight directions, boxes to squares.
      if (tool === 'line' && Math.min(Math.abs(dx), Math.abs(dy)) * 2 < long)
        [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
      else [dx, dy] = [long * (Math.sign(dx) || 1), long * (Math.sign(dy) || 1)];
    }
    const color = pack(s.second ? second : first);
    const now = copyGrid(s.base);
    const plot = (x: number, y: number) =>
      dab(x, y, size, (a, b) => inside(now, a, b) && (now.px[b * now.w + a] = color));
    SHAPES[tool as keyof typeof SHAPES](s.from.x, s.from.y, s.from.x + dx, s.from.y + dy, plot);
    s.now = now;
    setDraft(now);
  };
  const move = (e: ReactPointerEvent) => {
    const p = point(e);
    if (hover?.x !== p.x || hover.y !== p.y) setHover(p);
    const s = stroke.current;
    if (s && (s.at.x !== p.x || s.at.y !== p.y || tool in SHAPES)) drag(p, e.shiftKey);
  };
  const up = () => {
    const s = stroke.current;
    stroke.current = null;
    if (!s || !art) return;
    if (tool === 'marquee' && !s.area) return;
    if (s.now.px.some((c, i) => c !== s.base.px[i])) keep(s.now);
    else setDraft(null);
  };

  // ---- whole picture ----

  /** Changes the selected piece, or everything. */
  const transform = (whole: (a: Art) => Art, piece: (g: Grid) => Grid) => {
    if (!art || stroke.current) return;
    if (!selection) return commit(whole(art));
    const l = (lifted.current ??= { under: clear(art.grid, selection), piece: cut(art.grid, selection) });
    l.piece = piece(l.piece);
    const area = {
      w: l.piece.w,
      h: l.piece.h,
      x: selection.x + Math.floor((selection.w - l.piece.w) / 2),
      y: selection.y + Math.floor((selection.h - l.piece.h) / 2),
    };
    setSelection(area);
    keep(put(l.under, l.piece, area.x, area.y));
  };
  const flipX = () => transform((a) => ({ ...a, grid: mirrorX(a.grid), cx: a.grid.w - a.cx }), mirrorX);
  const flipY = () => transform((a) => ({ ...a, grid: mirrorY(a.grid), cy: a.grid.h - a.cy }), mirrorY);
  const rotate = () => transform((a) => ({ ...a, grid: turn(a.grid), cx: a.grid.h - a.cy, cy: a.cx }), turn);
  const resize = () =>
    art &&
    openDialog({
      kind: 'pixels',
      title: t('Change the size'),
      sizes: target.isStage ? BACKDROP_SIZES : SPRITE_SIZES,
      value: [art.grid.w, art.grid.h],
      canScale: true,
      done: (to, scale) => {
        drop();
        commit(resized(art, to, scale));
      },
    });

  const swap = () => change({ first: second, second: first });
  const keys = {
    undo: () => travel(-1),
    redo: () => travel(1),
    copy: () => {
      if (!art) return;
      clipboard = selection
        ? (lifted.current?.piece ?? cut(art.grid, selection))
        : cut(art.grid, { x: 0, y: 0, w: art.grid.w, h: art.grid.h });
    },
    paste: () => {
      if (!art || !clipboard) return;
      const { w, h } = clipboard;
      const at = selection ?? { x: Math.floor((art.grid.w - w) / 2), y: Math.floor((art.grid.h - h) / 2) };
      lifted.current = { under: art.grid, piece: clipboard };
      setSelection({ x: at.x, y: at.y, w, h });
      change({ tool: 'marquee' });
      keep(put(art.grid, clipboard, at.x, at.y));
    },
    remove: () => {
      if (!art || !selection) return;
      const grid = lifted.current?.under ?? clear(art.grid, selection);
      drop();
      keep(grid);
    },
  };
  useShortcuts(keys);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || stroke.current) return;
      // While a program runs, letters belong to it.
      if (vm.running || (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, dialog')))
        return;
      const letter = /^Key(.)$/.exec(e.code)?.[1] ?? e.key;
      const found = TOOLS.find(([, , , k]) => k === letter);
      if (found) pickTool(found[0]);
      else if (letter === 'X') swap();
      else if (e.key === '[') change({ size: Math.max(1, size - 1) });
      else if (e.key === ']') change({ size: Math.min(8, size + 1) });
      else if (e.key === '+') setZoom((z) => Math.min(8, z * 1.5));
      else if (e.key === '-') setZoom((z) => Math.max(0.5, z / 1.5));
      else if (e.key === 'Escape') drop();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  // ---- frames ----

  const frames = target.costumes.filter((c) => c.pixel);
  const before = frames[frames.findIndex((c) => c.id === costume.id) - 1];
  const newFrame = () => {
    if (!art) return;
    const made: Costume = {
      id: uid(),
      name: costume.name,
      ...pictureOf({ ...art, grid: emptyGrid(art.grid.w, art.grid.h) }),
    };
    addCostume(target.id, made);
  };

  const grid = art?.grid;
  const box = (a: Area) => ({ left: a.x * cell, top: a.y * cell, width: a.w * cell, height: a.h * cell });
  const from = Math.floor((size - 1) / 2);
  const sizeMatters = TRAIL.has(tool) || tool in SHAPES;
  const colors = grid ? colorsOf(grid, 40) : [];
  const palette = (label: Text, list: string[]) => (
    <section key={label}>
      <h3>{t(label)}</h3>
      <div className="palette">
        {list.map((c) => (
          <button
            key={c}
            type="button"
            className={c === first ? 'chip current' : 'chip'}
            style={{ background: c }}
            aria-label={c}
            title={c}
            onClick={() => change({ first: c })}
            onContextMenu={(e) => {
              e.preventDefault();
              change({ second: c });
            }}
          />
        ))}
      </div>
    </section>
  );
  return (
    <>
      <div className="paint-bar">
        <UndoButtons {...keys} />
        <ColorPick label={t('Color')} value={first} onChange={(c) => change({ first: c })} />
        <IconButton icon="swap" label={`${t('Swap the colors')} (X)`} onClick={swap} />
        <ColorPick label={t('Right button')} value={second} onChange={(c) => change({ second: c })} />
        {sizeMatters && (
          <span className="pen-sizes" role="group" aria-label={t('Size')}>
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={String(n)}
                aria-pressed={size === n}
                onClick={() => change({ size: n })}
              >
                <i style={{ width: n * 4, height: n * 4 }} />
              </button>
            ))}
          </span>
        )}
        <span className="divider" />
        <IconButton icon="copy" label={t('Copy')} onClick={keys.copy} />
        <IconButton icon="paste" label={t('Paste')} onClick={keys.paste} />
        <IconButton icon="trash" label={t('Delete selection')} onClick={keys.remove} />
        <IconButton icon="flip" label={t('Flip left to right')} onClick={flipX} />
        <IconButton icon="flip" className="quarter" label={t('Flip top to bottom')} onClick={flipY} />
        <IconButton icon="turn" label={t('Turn by 90°')} onClick={rotate} />
        <IconButton icon="resize" label={t('Change the size')} onClick={() => resize()} />
        <span className="divider" />
        <IconButton
          icon="grid"
          label={t('Show grid')}
          active={state.grid}
          onClick={() => change({ grid: !state.grid })}
        />
        <IconButton
          icon="onion"
          label={t('Show the previous frame')}
          active={state.onion}
          onClick={() => change({ onion: !state.onion })}
        />
      </div>
      <div className="paint-body pixel-body">
        <ToolColumn tools={TOOLS} tool={tool} onPick={pickTool} />
        <div ref={wrap} className="pixel-room">
          {art && grid && (
            <div
              className="pixel-board"
              style={{
                width: grid.w * cell,
                height: grid.h * cell,
                // Two squares per pixel would only blur the grid.
                ...(cell >= 5 ? { backgroundSize: `${cell * 2}px ${cell * 2}px` } : {}),
              }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onPointerLeave={() => setHover(null)}
              onContextMenu={(e) => e.preventDefault()}
            >
              {state.onion && before && <Onion costume={before} art={art} />}
              <canvas ref={canvas} aria-label={t('Drawing area')} />
              {state.grid && cell >= 5 && (
                <div className="pixel-grid" style={{ backgroundSize: `${cell}px ${cell}px` }} />
              )}
              {selection && <div className="pixel-selection" style={box(selection)} />}
              {hover && !selection && sizeMatters && (
                <div className="pixel-hover" style={box({ x: hover.x - from, y: hover.y - from, w: size, h: size })} />
              )}
            </div>
          )}
        </div>
        <aside className="pixel-side">
          <section>
            <h3>{t('Preview')}</h3>
            <Animation frames={frames} fps={state.fps} />
            <label className="fps">
              <input
                type="range"
                min={0}
                max={24}
                value={state.fps}
                aria-label={t('Frames per second')}
                onChange={(e) => change({ fps: Number(e.target.value) })}
              />
              <output title={t('Frames per second')}>{state.fps}</output>
            </label>
            <button type="button" className="secondary" onClick={newFrame}>
              <Icon name="plus" size={16} />
              {t('New frame')}
            </button>
            <p className="hint" dir="ltr">
              {grid && `${grid.w} × ${grid.h}`}
              {hover && grid && inside(grid, hover.x, hover.y) && ` · ${hover.x + 1}, ${hover.y + 1}`}
            </p>
          </section>
          {colors.length > 0 && palette('In this picture', colors)}
          {PALETTES.map(([name, list]) =>
            palette(
              name,
              list.map((c) => `#${c}`),
            ),
          )}
        </aside>
      </div>
      <Zoom zoom={zoom} onChange={setZoom} />
    </>
  );
}

/** The frame before this one, faintly, with both rotation centres in the same place. */
function Onion({ costume: c, art }: { costume: Costume; art: Art }) {
  const { grid, unit, cx, cy } = art;
  const across = (units: number) => `${(units / unit / grid.w) * 100}%`;
  const downwards = (units: number) => `${(units / unit / grid.h) * 100}%`;
  return (
    <img
      className="pixel-onion"
      src={c.data}
      alt=""
      draggable={false}
      style={{
        left: across(cx * unit - c.cx),
        top: downwards(cy * unit - c.cy),
        width: across(c.width),
        height: downwards(c.height),
      }}
    />
  );
}

/** Plays all pixel art costumes one after the other. */
function Animation({ frames, fps }: { frames: Costume[]; fps: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useTarget();
  const still = target.costumes[target.costume]!;
  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    const all = fps ? frames : [still];
    // Room for all of them around their common centre.
    const left = Math.max(...all.map((f) => f.cx));
    const top = Math.max(...all.map((f) => f.cy));
    const w = left + Math.max(...all.map((f) => f.width - f.cx));
    const h = top + Math.max(...all.map((f) => f.height - f.cy));
    const k = Math.min(c.width / w, c.height / h);
    let i = 0;
    const draw = () => {
      const f = all[i % all.length];
      const img = f && costumeImage(f, draw);
      // While it loads the last one stays.
      if (!f || !img) return;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        img,
        (c.width - w * k) / 2 + (left - f.cx) * k,
        (c.height - h * k) / 2 + (top - f.cy) * k,
        f.width * k,
        f.height * k,
      );
    };
    draw();
    if (all.length < 2) return;
    const timer = setInterval(() => {
      i++;
      draw();
    }, 1000 / fps);
    return () => clearInterval(timer);
  }, [frames.map((f) => f.id + f.data.length).join(), still, fps]);
  return <canvas ref={canvas} className="pixel-preview" width={256} height={256} />;
}
