import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { t as translate, type Text } from '../i18n';
import { STAGE_H, STAGE_W } from '../model/types';
import { askText } from '../ui/dialogs';
import { IconButton, type IconName } from '../ui/Icon';
import { parseColor } from '../vm/values';
import {
  BITMAP_SCALE,
  ColorPick,
  History,
  NONE,
  SizeField,
  ToolColumn,
  UndoButtons,
  usePaintStyle,
  samePicture,
  useShortcuts,
  type EditorProps,
  type Picture,
} from './shared';
import { usePinchZoom } from '../ui/pinch';
import { ZOOM, Zoom } from './VectorEditor';

type Tool = 'brush' | 'line' | 'circle' | 'rect' | 'text' | 'fill' | 'eraser' | 'marquee';
const TOOLS: [Tool, IconName, Text][] = [
  ['brush', 'brush', 'Brush'],
  ['line', 'line', 'Line'],
  ['circle', 'circle', 'Circle'],
  ['rect', 'rect', 'Rectangle'],
  ['text', 'text', 'Text'],
  ['fill', 'fill', 'Fill'],
  ['eraser', 'eraser', 'Eraser'],
  ['marquee', 'marquee', 'Select'],
];
/** What the board shows, in image pixels. */
interface Frame {
  W: number;
  H: number;
  /** Image pixels per stage unit. */
  s: number;
  /** Where the rotation centre lies. */
  mx: number;
  my: number;
}
/** Usually the board is the whole stage. */
const STAGE: Frame = {
  W: STAGE_W * BITMAP_SCALE,
  H: STAGE_H * BITMAP_SCALE,
  s: BITMAP_SCALE,
  mx: (STAGE_W * BITMAP_SCALE) / 2,
  my: (STAGE_H * BITMAP_SCALE) / 2,
};
/** At the resolution of a very fine picture the stage would be far too large, so the board is just that picture. */
function frameOf(img: HTMLImageElement, c: Picture): Frame {
  const s = img.naturalWidth / c.width;
  if (s < BITMAP_SCALE * 1.1) return STAGE;
  // Some room to draw around it.
  const [x, y] =
    c.width < STAGE_W && c.height < STAGE_H
      ? [img.naturalWidth, img.naturalHeight].map((v) => Math.round(v * 0.08))
      : [0, 0];
  return {
    W: img.naturalWidth + 2 * x!,
    H: img.naturalHeight + 2 * y!,
    s,
    mx: x! + c.cx * s,
    my: y! + c.cy * s,
  };
}
/** Fewer steps for huge pictures: together they take at most about 300 MB. */
const stepsFor = ({ W, H }: Frame): number => Math.max(5, Math.min(25, Math.floor(300e6 / (W * H * 4))));
const EMPTY: Picture = {
  format: 'png',
  width: 1,
  height: 1,
  cx: 0,
  cy: 0,
  data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
};
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A cut-out piece that floats above the picture until it is put down. */
interface Floating extends Box {
  image: HTMLCanvasElement;
}

const sheet = (w: number, h: number): CanvasRenderingContext2D => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
};

/** Trims empty borders and works out where the centre went. */
function cropToPicture(ctx: CanvasRenderingContext2D, { W, H, s, mx, my }: Frame): Picture {
  const { data } = ctx.getImageData(0, 0, W, H);
  let [x0, y0, x1, y1] = [W, H, -1, -1];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (data[(y * W + x) * 4 + 3]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return EMPTY;
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  const out = sheet(w, h);
  out.drawImage(ctx.canvas, -x0, -y0);
  return {
    format: 'png',
    data: out.canvas.toDataURL('image/png'),
    width: w / s,
    height: h / s,
    cx: (mx - x0) / s,
    cy: (my - y0) / s,
  };
}

/** The whole of a picture that is larger than the board, with the board's middle at (cx, cy). */
interface Rest {
  canvas: HTMLCanvasElement;
  cx: number;
  cy: number;
}
interface Step {
  board: ImageData;
  rest: Rest | null;
}
/** Draws a picture on the board and returns all of it if some lies outside. */
function lay(ctx: CanvasRenderingContext2D, img: HTMLImageElement, c: Picture, f: Frame): Rest | null {
  const { W, H, s, mx, my } = f;
  const [x, y, w, h] = [mx - c.cx * s, my - c.cy * s, c.width * s, c.height * s];
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = !c.pixel;
  ctx.drawImage(img, x, y, w, h);
  if (f !== STAGE || (x > -1 && y > -1 && x + w < W + 1 && y + h < H + 1)) return null;
  const [x0, y0] = [Math.min(0, Math.round(x)), Math.min(0, Math.round(y))];
  const [x1, y1] = [Math.max(W, Math.round(x + w)), Math.max(H, Math.round(y + h))];
  const all = sheet(x1 - x0, y1 - y0);
  all.imageSmoothingEnabled = !c.pixel;
  all.drawImage(img, x - x0, y - y0, w, h);
  return { canvas: all.canvas, cx: W / 2 - x0, cy: H / 2 - y0 };
}
/** The board as a picture, put back into what lies around it. */
function toPicture(ctx: CanvasRenderingContext2D, rest: Rest | null, frame: Frame): Picture {
  if (!rest) return cropToPicture(ctx, frame);
  const { W, H, s } = frame;
  const { width, height } = rest.canvas;
  const [x, y] = [rest.cx - W / 2, rest.cy - H / 2];
  const all = sheet(width, height);
  all.drawImage(rest.canvas, 0, 0);
  all.clearRect(x, y, W, H);
  all.drawImage(ctx.canvas, x, y);
  return {
    format: 'png',
    data: all.canvas.toDataURL('image/png'),
    width: width / s,
    height: height / s,
    cx: rest.cx / s,
    cy: rest.cy / s,
  };
}
const mirrored = (from: HTMLCanvasElement, sx: number, sy: number): HTMLCanvasElement => {
  const to = sheet(from.width, from.height);
  to.translate(sx < 0 ? from.width : 0, sy < 0 ? from.height : 0);
  to.scale(sx, sy);
  to.drawImage(from, 0, 0);
  return to.canvas;
};

function flood(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  const { width: W, height: H } = ctx.canvas;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const img = ctx.getImageData(0, 0, W, H);
  const px = new Uint32Array(img.data.buffer);
  const from = px[y * W + x]!;
  const [r, g, b] = color === NONE ? [0, 0, 0] : parseColor(color);
  const to = new Uint32Array(new Uint8ClampedArray([r, g, b, color === NONE ? 0 : 255]).buffer)[0]!;
  if (from === to) return;
  const base = [from & 255, (from >> 8) & 255, (from >> 16) & 255, from >>> 24];
  // A little tolerance swallows the soft pixels along smooth edges.
  const same = (i: number) => {
    const c = px[i]!;
    return (
      c === from ||
      (Math.abs((c & 255) - base[0]!) < 40 &&
        Math.abs(((c >> 8) & 255) - base[1]!) < 40 &&
        Math.abs(((c >> 16) & 255) - base[2]!) < 40 &&
        Math.abs((c >>> 24) - base[3]!) < 40)
    );
  };
  const seen = new Uint8Array(W * H);
  const todo = [y * W + x];
  while (todo.length) {
    const i = todo.pop()!;
    if (seen[i] || !same(i)) continue;
    seen[i] = 1;
    const cx = i % W;
    if (cx) todo.push(i - 1);
    if (cx < W - 1) todo.push(i + 1);
    if (i >= W) todo.push(i - W);
    if (i < W * (H - 1)) todo.push(i + W);
  }
  seen.forEach((s, i) => s && (px[i] = to));
  ctx.putImageData(img, 0, 0);
}

let clipboard: Floating | null = null;

export function BitmapEditor({ costume, onChange }: EditorProps) {
  const { t } = useTranslation();
  const view = useRef<HTMLCanvasElement>(null);
  const [art] = useState(() => sheet(STAGE.W, STAGE.H));
  const [frame, setFrame] = useState(STAGE);
  const { W, H } = frame;
  const history = useRef(new History<Step>(25));
  const known = useRef<Picture | null>(null);
  const rest = useRef<Rest | null>(null);
  const floating = useRef<Floating | null>(null);
  const stroke = useRef<{
    x: number;
    y: number;
    px: number;
    py: number;
    mode: 'draw' | 'move' | 'mark';
    before: Floating | null;
  } | null>(null);
  const [tool, setTool] = useState<Tool>('brush');
  const [style, setStyle] = usePaintStyle();
  const [filled, setFilled] = useState(true);
  const [zoom, setZoom] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  usePinchZoom(box, zoom, setZoom, ZOOM);

  const paint = (preview?: (c: CanvasRenderingContext2D) => void) => {
    const c = view.current?.getContext('2d');
    if (!c) return;
    c.clearRect(0, 0, W, H);
    c.drawImage(art.canvas, 0, 0);
    const f = floating.current;
    if (f) {
      c.drawImage(f.image, f.x, f.y);
      c.save();
      c.setLineDash([4 * unit, 3 * unit]);
      c.lineWidth = unit;
      c.strokeStyle = '#e4572e';
      c.strokeRect(f.x, f.y, f.w, f.h);
      c.restore();
    }
    preview?.(c);
  };
  const commit = () => {
    history.current.push({ board: art.getImageData(0, 0, W, H), rest: rest.current });
    const p = toPicture(art, rest.current, frame);
    known.current = p;
    onChange(p);
    paint();
  };
  const putDown = () => {
    const f = floating.current;
    if (!f) return;
    floating.current = null;
    art.drawImage(f.image, f.x, f.y);
    commit();
  };

  useEffect(() => {
    if (samePicture(known.current, costume)) return;
    known.current = costume;
    const img = new Image();
    let live = true;
    img.onload = () => {
      if (!live) return;
      const f = frameOf(img, costume);
      // Also clears the board.
      art.canvas.width = f.W;
      art.canvas.height = f.H;
      rest.current = lay(art, img, costume, f);
      history.current = new History(stepsFor(f));
      history.current.reset({ board: art.getImageData(0, 0, f.W, f.H), rest: rest.current });
      setFrame(f);
      paint();
    };
    img.src = costume.data;
    return () => {
      live = false;
    };
  }, [costume.data, costume.width, costume.height, costume.cx, costume.cy]);

  // Another size clears the canvas on the page.
  useEffect(() => paint(), [frame]);

  const point = (e: PointerEvent | ReactPointerEvent) => {
    const r = view.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const ink = style.fill === NONE ? (style.stroke === NONE ? '#000000' : style.stroke) : style.fill;
  /** Image pixels per unit on the board, so brushes look equally large in every picture. */
  const unit = Math.max(W / STAGE_W, H / STAGE_H);
  const size = style.brush * unit;

  const shape = (
    c: CanvasRenderingContext2D,
    a: { x: number; y: number },
    b: { x: number; y: number },
    square: boolean,
  ) => {
    let [dx, dy] = [b.x - a.x, b.y - a.y];
    if (square && tool !== 'line') {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = m * (Math.sign(dx) || 1);
      dy = m * (Math.sign(dy) || 1);
    }
    c.save();
    c.strokeStyle = c.fillStyle = ink;
    c.lineWidth = size;
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    if (tool === 'circle') c.ellipse(a.x + dx / 2, a.y + dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, 7);
    else if (tool === 'rect') c.rect(a.x, a.y, dx, dy);
    else {
      c.moveTo(a.x, a.y);
      c.lineTo(a.x + dx, a.y + dy);
    }
    if (tool === 'line' || !filled) c.stroke();
    else c.fill();
    c.restore();
  };
  const segment = (x0: number, y0: number, x1: number, y1: number) => {
    art.save();
    art.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    art.strokeStyle = ink;
    art.lineWidth = size;
    art.lineCap = 'round';
    art.beginPath();
    art.moveTo(x0, y0);
    art.lineTo(x1 + 0.01, y1);
    art.stroke();
    art.restore();
    paint();
  };

  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const p = point(e);
    const f = floating.current;
    if (tool === 'fill') {
      flood(art, Math.floor(p.x), Math.floor(p.y), style.fill);
      return commit();
    }
    if (tool === 'text') {
      void askText(translate('Text'), translate('Text to draw'), '').then((text) => {
        if (!text) return;
        art.font = `${Math.max(24, size * 2)}px sans-serif`;
        art.fillStyle = ink;
        art.fillText(text, p.x, p.y);
        commit();
      });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const inside = f && p.x >= f.x && p.y >= f.y && p.x <= f.x + f.w && p.y <= f.y + f.h;
    if (tool === 'marquee' && !inside) putDown();
    stroke.current = {
      ...p,
      px: p.x,
      py: p.y,
      mode: tool === 'marquee' ? (inside ? 'move' : 'mark') : 'draw',
      before: f ? { ...f } : null,
    };
    if (tool === 'brush' || tool === 'eraser') segment(p.x, p.y, p.x, p.y);
  };
  const move = (e: ReactPointerEvent) => {
    const s = stroke.current;
    if (!s) return;
    const p = point(e);
    if (s.mode === 'move') {
      floating.current = { ...s.before!, x: s.before!.x + p.x - s.x, y: s.before!.y + p.y - s.y };
      paint();
    } else if (s.mode === 'mark')
      paint((c) => {
        c.save();
        c.setLineDash([4 * unit, 3 * unit]);
        c.lineWidth = unit;
        c.strokeStyle = '#e4572e';
        c.strokeRect(s.x, s.y, p.x - s.x, p.y - s.y);
        c.restore();
      });
    else if (tool === 'brush' || tool === 'eraser') segment(s.px, s.py, p.x, p.y);
    else paint((c) => shape(c, s, p, e.shiftKey));
    s.px = p.x;
    s.py = p.y;
  };
  const up = (e: ReactPointerEvent) => {
    const s = stroke.current;
    stroke.current = null;
    if (!s || s.mode === 'move') return;
    const p = point(e);
    if (s.mode === 'mark') {
      const x = Math.max(0, Math.round(Math.min(s.x, p.x)));
      const y = Math.max(0, Math.round(Math.min(s.y, p.y)));
      const w = Math.min(W, Math.round(Math.max(s.x, p.x))) - x;
      const h = Math.min(H, Math.round(Math.max(s.y, p.y))) - y;
      if (w > 3 && h > 3) {
        const cut = sheet(w, h);
        cut.drawImage(art.canvas, -x, -y);
        art.clearRect(x, y, w, h);
        floating.current = { x, y, w, h, image: cut.canvas };
      }
      return paint();
    }
    if (tool !== 'brush' && tool !== 'eraser') {
      if (Math.hypot(p.x - s.x, p.y - s.y) < 2) return paint();
      shape(art, s, p, e.shiftKey);
    }
    commit();
  };

  const travel = (by: number) => {
    floating.current = null;
    const step = history.current.go(by);
    if (!step) return paint();
    art.putImageData(step.board, 0, 0);
    rest.current = step.rest;
    const p = toPicture(art, rest.current, frame);
    known.current = p;
    onChange(p);
    paint();
  };
  const flip = (sx: number, sy: number) => {
    putDown();
    const copy = mirrored(art.canvas, sx, sy);
    art.clearRect(0, 0, W, H);
    art.drawImage(copy, 0, 0);
    const r = rest.current;
    if (r)
      rest.current = {
        canvas: mirrored(r.canvas, sx, sy),
        cx: sx < 0 ? r.canvas.width - r.cx : r.cx,
        cy: sy < 0 ? r.canvas.height - r.cy : r.cy,
      };
    commit();
  };
  const keys = {
    undo: () => travel(-1),
    redo: () => travel(1),
    copy: () => {
      if (floating.current) clipboard = { ...floating.current };
    },
    paste: () => {
      if (!clipboard) return;
      putDown();
      setTool('marquee');
      floating.current = { ...clipboard, x: clipboard.x + 20, y: clipboard.y + 20 };
      paint();
    },
    remove: () => {
      if (!floating.current) return;
      floating.current = null;
      commit();
    },
  };
  useShortcuts(keys);
  const finish = useRef(putDown);
  finish.current = putDown;
  // Leaving with a floating piece must not lose it.
  useEffect(() => () => finish.current(), []);

  return (
    <>
      <div className="paint-bar">
        <UndoButtons {...keys} />
        <ColorPick label={t('Color')} value={style.fill} onChange={(fill) => setStyle({ fill })} />
        {tool !== 'fill' && tool !== 'marquee' && (
          <SizeField
            label={t('Size')}
            max={100}
            value={style.brush}
            onChange={(brush) => setStyle({ brush: Math.max(1, brush) })}
          />
        )}
        {(tool === 'circle' || tool === 'rect') && (
          <label className="check">
            <input type="checkbox" checked={filled} onChange={(e) => setFilled(e.target.checked)} />
            {t('Filled')}
          </label>
        )}
        <span className="divider" />
        <IconButton icon="copy" label={t('Copy')} onClick={keys.copy} />
        <IconButton icon="paste" label={t('Paste')} onClick={keys.paste} />
        <IconButton icon="trash" label={t('Delete selection')} onClick={keys.remove} />
        <IconButton icon="flip" label={t('Flip left to right')} onClick={() => flip(-1, 1)} />
        <IconButton icon="flip" className="quarter" label={t('Flip top to bottom')} onClick={() => flip(1, -1)} />
      </div>
      <div className="paint-body">
        <ToolColumn
          tools={TOOLS}
          tool={tool}
          onPick={(t) => {
            if (t !== 'marquee') putDown();
            setTool(t);
          }}
        />
        <div className="board scroll" ref={box}>
          <canvas
            ref={view}
            width={W}
            height={H}
            style={{ width: `calc(${zoom} * min(100cqw, 100cqh * ${W / H}))`, aspectRatio: `${W} / ${H}` }}
            className="bitmap"
            aria-label={t('Drawing area')}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
          />
        </div>
      </div>
      <Zoom zoom={zoom} onChange={setZoom} />
    </>
  );
}

/** Turns any picture into a bitmap of the same size and centre. */
export async function toBitmap(c: Picture, url: string): Promise<Picture> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const ctx = sheet(STAGE.W, STAGE.H);
  return toPicture(ctx, lay(ctx, img, c, STAGE), STAGE);
}
export const toVector = (c: Picture): Picture => ({
  ...c,
  pixel: undefined,
  format: 'svg',
  data: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${c.width}" height="${c.height}" viewBox="0 0 ${c.width} ${c.height}"><image width="${c.width}" height="${c.height}" xlink:href="${c.data}"/></svg>`,
});
