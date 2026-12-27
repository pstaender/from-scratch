import paper from 'paper/dist/paper-core';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { t as translate, type Text } from '../i18n';
import { STAGE_H, STAGE_W } from '../model/types';
import { askText } from '../ui/dialogs';
import { IconButton, type IconName } from '../ui/Icon';
import { listenForPinch } from '../ui/pinch';
import {
  ColorPick,
  History,
  NONE,
  SizeField,
  ToolColumn,
  UndoButtons,
  usePaintStyle,
  samePicture,
  useShortcuts,
  type Picture,
  type EditorProps,
  type PaintStyle,
} from './shared';

type Tool = 'select' | 'reshape' | 'brush' | 'eraser' | 'fill' | 'text' | 'line' | 'circle' | 'rect';
const TOOLS: [Tool, IconName, Text][] = [
  ['select', 'select', 'Select'],
  ['reshape', 'reshape', 'Reshape'],
  ['brush', 'brush', 'Brush'],
  ['eraser', 'eraser', 'Eraser'],
  ['fill', 'fill', 'Fill'],
  ['text', 'text', 'Text'],
  ['line', 'line', 'Line'],
  ['circle', 'circle', 'Circle'],
  ['rect', 'rect', 'Rectangle'],
];
const ACCENT = '#e4572e';
let clipboard: string[] = [];

type Leaf = paper.PathItem | paper.PointText | paper.Shape;
const leaves = (item: paper.Item): paper.Item[] =>
  item instanceof paper.Group || item instanceof paper.Layer ? item.children.flatMap(leaves) : [item];

/** The drawing surface. Works in stage units with the rotation centre at the middle of a 480×360 board. */
class Board {
  readonly scope = new paper.PaperScope();
  readonly content: paper.Layer;
  private readonly guides: paper.Layer;
  readonly history = new History<string>(60);
  selected: paper.Item[] = [];
  private reshaping: paper.Path | null = null;
  tool: Tool = 'select';
  style!: PaintStyle;
  /** Called after every finished change. */
  onCommit: () => void = () => {};
  onSelect: () => void = () => {};

  private draft: paper.Path | null = null;
  private start = new paper.Point(0, 0);
  private action: ((e: paper.ToolEvent) => void) | null = null;
  private changed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.scope.setup(canvas);
    this.scope.settings.handleSize = 7;
    this.content = this.scope.project.activeLayer;
    this.guides = new paper.Layer();
    this.content.activate();
    const t = new paper.Tool();
    t.minDistance = 1;
    t.onMouseDown = (e: paper.ToolEvent) => this.down(e);
    t.onMouseDrag = (e: paper.ToolEvent) => this.drag(e);
    t.onMouseUp = (e: paper.ToolEvent) => this.up(e);
  }

  use(): void {
    this.scope.activate();
    this.content.activate();
  }
  /** The point of the stage in the middle of the view. */
  private middle = new paper.Point(STAGE_W / 2, STAGE_H / 2);
  /** Prepares the next `fit`, so that the point under the pointer stays where it is. */
  zoomAt(x: number, y: number, factor: number): void {
    const p = this.scope.view.viewToProject(new paper.Point(x, y));
    this.middle = p.add(this.middle.subtract(p).divide(factor));
  }
  pan(dx: number, dy: number): void {
    this.middle = this.middle.add(new paper.Point(dx, dy).multiply(this.unit));
  }
  fit(width: number, height: number, zoom: number): void {
    this.scope.view.viewSize = new paper.Size(width, height);
    this.scope.view.zoom = Math.min(width / (STAGE_W + 24), height / (STAGE_H + 24)) * zoom;
    const [w, h] = [STAGE_W / 2, STAGE_H / 2];
    const keep = (v: number, max: number) => (zoom <= 1 ? max / 2 : Math.max(0, Math.min(max, v)));
    this.middle = new paper.Point(keep(this.middle.x, STAGE_W), keep(this.middle.y, STAGE_H));
    this.scope.view.center = this.middle;
    const cross = this.scope.view.projectToView(new paper.Point(w, h));
    this.scope.view.element.parentElement?.style.setProperty('--cross', `${cross.x}px ${cross.y}px`);
    this.guide();
  }
  dispose(): void {
    this.scope.project.remove();
    this.scope.tool?.remove();
  }

  // ---- reading and writing ----

  load(svg: string, cx: number, cy: number): void {
    this.use();
    this.content.removeChildren();
    this.selected = [];
    this.reshaping = null;
    const root = this.scope.project.importSVG(svg, { insert: false, expandShapes: true, applyMatrix: true });
    if (root) {
      for (const c of [...(root.children ?? [])]) if (c.clipMask) c.remove();
      root.translate(new paper.Point(STAGE_W / 2 - cx, STAGE_H / 2 - cy));
      this.content.addChildren(root instanceof paper.Group ? [...root.children] : [root]);
    }
    this.history.reset(this.snapshot());
    this.guide();
  }
  toPicture() {
    const b = this.content.strokeBounds;
    if (!this.content.children.length || (!b.width && !b.height))
      return {
        format: 'svg' as const,
        data: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"/>',
        width: 1,
        height: 1,
        cx: 0,
        cy: 0,
      };
    // Half a pixel of room keeps smooth edges from being cut off.
    const box = b.expand(1);
    this.scope.project.deselectAll();
    const body = this.content.exportSVG({ asString: true }) as string;
    this.guide();
    const n = (v: number) => Number(v.toFixed(3));
    const [w, h] = [n(box.width), n(box.height)];
    return {
      format: 'svg' as const,
      width: w,
      height: h,
      cx: n(STAGE_W / 2 - box.x),
      cy: n(STAGE_H / 2 - box.y),
      data: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="${n(box.x)} ${n(box.y)} ${w} ${h}">${body}</svg>`,
    };
  }
  private snapshot(): string {
    this.scope.project.deselectAll();
    return this.content.exportJSON();
  }
  commit(): void {
    this.history.push(this.snapshot());
    this.guide();
    this.onCommit();
  }
  travel(by: number): void {
    const json = this.history.go(by);
    if (json === undefined) return;
    this.use();
    this.content.removeChildren();
    this.content.importJSON(json);
    // importJSON on a layer can nest the restored layer inside it.
    for (const c of [...this.content.children])
      if (c instanceof paper.Layer) this.content.addChildren(c.removeChildren());
    for (const c of [...this.content.children]) if (c instanceof paper.Layer) c.remove();
    this.select([]);
    this.reshaping = null;
    this.guide();
    this.onCommit();
  }

  // ---- selection ----

  select(items: paper.Item[]): void {
    this.selected = items;
    this.guide();
    this.onSelect();
  }
  setTool(tool: Tool): void {
    this.tool = tool;
    this.reshaping = null;
    if (tool !== 'select') this.select([]);
    this.guide();
  }
  private get unit(): number {
    return 1 / this.scope.view.zoom;
  }
  private box(): paper.Rectangle | null {
    return this.selected.length ? this.selected.map((i) => i.bounds).reduce((a, b) => a.unite(b)) : null;
  }
  private handles(b: paper.Rectangle): { name: string; at: paper.Point; pivot: paper.Point }[] {
    return [
      { name: 'both', at: b.topLeft, pivot: b.bottomRight },
      { name: 'both', at: b.topRight, pivot: b.bottomLeft },
      { name: 'both', at: b.bottomLeft, pivot: b.topRight },
      { name: 'both', at: b.bottomRight, pivot: b.topLeft },
      { name: 'x', at: b.leftCenter, pivot: b.rightCenter },
      { name: 'x', at: b.rightCenter, pivot: b.leftCenter },
      { name: 'y', at: b.topCenter, pivot: b.bottomCenter },
      { name: 'y', at: b.bottomCenter, pivot: b.topCenter },
      { name: 'rotate', at: b.topCenter.subtract(new paper.Point(0, 22 * this.unit)), pivot: b.center },
    ];
  }
  private guide(): void {
    this.scope.activate();
    this.guides.removeChildren();
    this.scope.project.deselectAll();
    if (this.reshaping) this.reshaping.fullySelected = true;
    const b = this.box();
    if (b && this.tool === 'select') {
      this.guides.activate();
      new paper.Path.Rectangle({ rectangle: b, strokeColor: ACCENT, strokeWidth: this.unit });
      for (const h of this.handles(b))
        new paper.Path.Circle({
          center: h.at,
          radius: 4.5 * this.unit,
          fillColor: h.name === 'rotate' ? ACCENT : 'white',
          strokeColor: ACCENT,
          strokeWidth: 1.5 * this.unit,
        });
      this.content.activate();
    }
  }
  private top(item: paper.Item): paper.Item {
    let i = item;
    while (i.parent && i.parent !== this.content) i = i.parent;
    return i;
  }
  private hit(p: paper.Point, extra: object = {}): paper.HitResult | null {
    return this.content.hitTest(p, { fill: true, stroke: true, segments: false, tolerance: 4 * this.unit, ...extra });
  }

  // ---- tools ----

  private paint(p: paper.Path): paper.Path {
    p.fillColor = this.style.fill === NONE ? null : new paper.Color(this.style.fill);
    p.strokeColor = this.style.stroke === NONE || !this.style.width ? null : new paper.Color(this.style.stroke);
    p.strokeWidth = this.style.width;
    return p;
  }

  private down(e: paper.ToolEvent): void {
    this.use();
    this.start = e.point;
    this.changed = false;
    this.action = null;
    switch (this.tool) {
      case 'select':
        return this.downSelect(e);
      case 'reshape':
        return this.downReshape(e);
      case 'brush':
      case 'eraser':
        this.draft = new paper.Path({
          segments: [e.point],
          strokeWidth: this.style.brush,
          strokeCap: 'round',
          strokeJoin: 'round',
          strokeColor:
            this.tool === 'eraser' ? '#c9cfca' : this.style.fill === NONE ? this.style.stroke : this.style.fill,
        });
        return;
      case 'fill': {
        const item = this.hit(e.point)?.item;
        if (!item) return;
        const color = this.style.fill === NONE ? null : new paper.Color(this.style.fill);
        if (item instanceof paper.Path && !item.closed && !item.fillColor) item.strokeColor = color;
        else item.fillColor = color;
        return this.commit();
      }
      case 'text': {
        const old = this.hit(e.point)?.item;
        void this.type(old instanceof paper.PointText ? old : null, e.point);
        return;
      }
      default:
    }
  }

  async type(old: paper.PointText | null, at: paper.Point): Promise<void> {
    const text = await askText(translate('Text'), translate('Text to draw'), old?.content ?? '');
    if (text === null) return;
    this.use();
    if (old) old.content = text;
    else
      new paper.PointText({
        point: at,
        content: text,
        fontSize: 28,
        fontFamily: 'sans-serif',
        fillColor:
          this.style.fill === NONE ? (this.style.stroke === NONE ? '#000' : this.style.stroke) : this.style.fill,
      });
    this.commit();
  }

  private downSelect(e: paper.ToolEvent): void {
    const b = this.box();
    const grab = b && this.handles(b).find((h) => h.at.getDistance(e.point) < 9 * this.unit);
    if (b && grab) {
      let last = e.point;
      this.action = (ev) => {
        if (grab.name === 'rotate') {
          let by = ev.point.subtract(grab.pivot).angle - last.subtract(grab.pivot).angle;
          if (ev.modifiers.shift)
            by =
              Math.round(ev.point.subtract(grab.pivot).angle / 15) * 15 -
              Math.round(last.subtract(grab.pivot).angle / 15) * 15;
          for (const i of this.selected) i.rotate(by, grab.pivot);
        } else {
          const was = last.subtract(grab.pivot);
          const now = ev.point.subtract(grab.pivot);
          const ratio = (a: number, z: number) => (Math.abs(z) < 0.5 || Math.abs(a) < 0.5 ? null : a / z);
          let sx = grab.name === 'y' ? 1 : ratio(now.x, was.x);
          let sy = grab.name === 'x' ? 1 : ratio(now.y, was.y);
          if (sx === null || sy === null) return;
          if (grab.name === 'both' && ev.modifiers.shift) sx = sy = now.length / was.length;
          for (const i of this.selected) i.scale(sx, sy, grab.pivot);
        }
        last = ev.point;
        this.changed = true;
        this.guide();
      };
      return;
    }
    const found = this.hit(e.point)?.item;
    if (found) {
      const item = this.top(found);
      if (e.modifiers.shift)
        this.select(this.selected.includes(item) ? this.selected.filter((i) => i !== item) : [...this.selected, item]);
      else if (!this.selected.includes(item)) this.select([item]);
      this.action = (ev) => {
        for (const i of this.selected) i.translate(ev.delta);
        this.changed = true;
        this.guide();
      };
      return;
    }
    if (!e.modifiers.shift) this.select([]);
    const before = this.selected;
    this.action = (ev) => {
      const r = new paper.Rectangle(this.start, ev.point);
      this.select([
        ...new Set([
          ...before,
          ...this.content.children.filter(
            (c) => r.contains(c.bounds) || c.intersects(new paper.Path.Rectangle({ rectangle: r, insert: false })),
          ),
        ]),
      ]);
      this.guides.activate();
      new paper.Path.Rectangle({
        rectangle: r,
        strokeColor: ACCENT,
        strokeWidth: this.unit,
        dashArray: [4 * this.unit, 3 * this.unit],
      });
      this.content.activate();
    };
  }

  private downReshape(e: paper.ToolEvent): void {
    const path = this.reshaping;
    const h = path?.hitTest(e.point, { segments: true, handles: true, stroke: true, tolerance: 7 * this.unit });
    if (path && h) {
      if (h.type === 'segment' && e.modifiers.alt && path.segments.length > 2) {
        h.segment.remove();
        return this.commit();
      }
      const segment =
        h.type === 'stroke' ? path.divideAt(h.location) && path.getNearestLocation(e.point).segment : h.segment;
      this.changed = h.type === 'stroke';
      this.action = (ev) => {
        if (h.type === 'handle-in') {
          segment.handleIn = segment.handleIn.add(ev.delta);
          if (!ev.modifiers.alt) segment.handleOut = segment.handleOut.subtract(ev.delta);
        } else if (h.type === 'handle-out') {
          segment.handleOut = segment.handleOut.add(ev.delta);
          if (!ev.modifiers.alt) segment.handleIn = segment.handleIn.subtract(ev.delta);
        } else segment.point = segment.point.add(ev.delta);
        this.changed = true;
      };
      return;
    }
    const item = this.hit(e.point)?.item;
    this.reshaping = item instanceof paper.Path ? item : null;
    this.guide();
  }

  private drag(e: paper.ToolEvent): void {
    this.use();
    if (this.action) return this.action(e);
    if ((this.tool === 'brush' || this.tool === 'eraser') && this.draft) return void this.draft.add(e.point);
    if (this.tool !== 'line' && this.tool !== 'circle' && this.tool !== 'rect') return;
    this.draft?.remove();
    let to = e.point;
    const d = to.subtract(this.start);
    if (e.modifiers.shift) {
      if (this.tool === 'line') d.angle = Math.round(d.angle / 45) * 45;
      else {
        const side = Math.max(Math.abs(d.x), Math.abs(d.y));
        d.set(side * (Math.sign(d.x) || 1), side * (Math.sign(d.y) || 1));
      }
      to = this.start.add(d);
    }
    const rectangle = new paper.Rectangle(this.start, to);
    this.draft = this.paint(
      this.tool === 'line'
        ? new paper.Path.Line(this.start, to)
        : this.tool === 'circle'
          ? new paper.Path.Ellipse(rectangle)
          : new paper.Path.Rectangle(rectangle),
    );
    if (this.tool === 'line') {
      this.draft.fillColor = null;
      this.draft.strokeCap = 'round';
      // A line has to be visible even when outlines are switched off.
      this.draft.strokeColor ??= new paper.Color(this.style.fill === NONE ? '#000' : this.style.fill);
      this.draft.strokeWidth ||= 2;
    }
  }

  private up(e: paper.ToolEvent): void {
    this.use();
    const { draft } = this;
    this.draft = null;
    this.action = null;
    if (draft && this.tool === 'brush') {
      if (draft.segments.length < 2) draft.add(e.point.add(new paper.Point(0.01, 0)));
      else draft.simplify(2);
      return this.commit();
    }
    if (draft && this.tool === 'eraser') {
      draft.remove();
      return this.erase(draft);
    }
    if (draft) return this.commit();
    if (this.changed) this.commit();
    else this.guide();
  }

  /** Cuts the dragged stroke out of everything it crosses. */
  private erase(stroke: paper.Path): void {
    const r = this.style.brush / 2;
    stroke.simplify(1);
    const steps = Math.max(1, Math.ceil(stroke.length / Math.max(2, r)));
    let shape: paper.PathItem = new paper.Path.Circle({ center: stroke.firstSegment.point, radius: r, insert: false });
    let prev = stroke.firstSegment.point;
    for (let i = 1; i <= steps && stroke.length; i++) {
      const p = stroke.getPointAt((stroke.length * i) / steps) ?? prev;
      const side = p.subtract(prev);
      if (side.length < 0.01) continue;
      const n = side.normalize(r).rotate(90, new paper.Point(0, 0));
      const quad = new paper.Path({
        segments: [prev.add(n), p.add(n), p.subtract(n), prev.subtract(n)],
        closed: true,
        insert: false,
      });
      shape = shape
        .unite(quad, { insert: false })
        .unite(new paper.Path.Circle({ center: p, radius: r, insert: false }), { insert: false });
      prev = p;
    }
    let hit = false;
    for (const item of leaves(this.content)) {
      if (!(item instanceof paper.PathItem) || !item.strokeBounds.intersects(shape.bounds)) continue;
      const open = item instanceof paper.Path && !item.closed && !item.fillColor;
      const rest = item.subtract(shape, { insert: false, trace: !open });
      hit = true;
      if (rest.isEmpty()) item.remove();
      else item.replaceWith(rest);
    }
    if (hit) this.commit();
    else this.guide();
  }

  // ---- buttons ----

  restyle(p: Partial<PaintStyle>): void {
    if (!this.selected.length || (p.fill === undefined && p.stroke === undefined && p.width === undefined)) return;
    this.use();
    for (const item of this.selected.flatMap(leaves) as Leaf[]) {
      if (p.fill !== undefined && !(item instanceof paper.Path && !item.closed && !item.fillColor))
        item.fillColor = p.fill === NONE ? null : new paper.Color(p.fill);
      if (p.stroke !== undefined) item.strokeColor = p.stroke === NONE ? null : new paper.Color(p.stroke);
      if (p.width !== undefined) item.strokeWidth = p.width;
    }
    this.commit();
  }
  remove(): void {
    if (this.reshaping) {
      this.reshaping.remove();
      this.reshaping = null;
      return this.commit();
    }
    if (!this.selected.length) return;
    for (const i of this.selected) i.remove();
    this.select([]);
    this.commit();
  }
  copy(): void {
    if (this.selected.length) clipboard = this.selected.map((i) => i.exportJSON());
  }
  paste(): void {
    if (!clipboard.length) return;
    this.use();
    const items = clipboard.map((j) => this.content.importJSON(j)).filter(Boolean);
    for (const i of items) i.translate(new paper.Point(12, 12));
    clipboard = items.map((i) => i.exportJSON());
    this.tool = 'select';
    this.select(items);
    this.commit();
  }
  arrange(how: 'front' | 'back'): void {
    const items = [...this.selected].sort((a, b) => a.index - b.index);
    if (!items.length) return;
    if (how === 'front') items.forEach((i) => i.bringToFront());
    else items.reverse().forEach((i) => i.sendToBack());
    this.commit();
  }
  group(): void {
    if (this.selected.length < 2) return;
    this.use();
    this.select([new paper.Group([...this.selected].sort((a, b) => a.index - b.index))]);
    this.commit();
  }
  ungroup(): void {
    const out = this.selected.flatMap((i) => {
      if (!(i instanceof paper.Group)) return [i];
      const kids = i.parent.insertChildren(i.index, i.removeChildren());
      i.remove();
      return kids;
    });
    this.select(out);
    this.commit();
  }
  flip(x: number, y: number): void {
    const items = this.selected.length ? this.selected : [...this.content.children];
    if (!items.length) return;
    const center = items.map((i) => i.bounds).reduce((a, b) => a.unite(b)).center;
    for (const i of items) i.scale(x, y, center);
    this.commit();
  }
}

export function VectorEditor({ costume, onChange }: EditorProps) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const board = useRef<Board | null>(null);
  const known = useRef<Picture | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [style, setStyle] = usePaintStyle();
  const [zoom, setZoom] = useState(1);
  const [, redraw] = useState(0);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    const b = new Board(canvas.current!);
    board.current = b;
    b.onCommit = () => {
      const p = b.toPicture();
      known.current = p;
      change.current(p);
    };
    b.onSelect = () => redraw((n) => n + 1);
    return () => {
      board.current = null;
      b.dispose();
    };
  }, []);
  useEffect(() => {
    const el = wrap.current!;
    const fit = () => board.current?.fit(el.clientWidth, el.clientHeight, zoom);
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    fit();
    let now = zoom;
    const offPinch = listenForPinch(el, (e, factor) => {
      const next = clampZoom(now * factor);
      if (next === now) return;
      const r = el.getBoundingClientRect();
      board.current?.zoomAt(e.clientX - r.left, e.clientY - r.top, next / now);
      now = next;
      board.current?.fit(el.clientWidth, el.clientHeight, now);
      setZoom(next);
    });
    const scroll = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || now <= 1) return;
      e.preventDefault();
      board.current?.pan(e.deltaX, e.deltaY);
      fit();
    };
    el.addEventListener('wheel', scroll, { passive: false });
    return () => {
      watch.disconnect();
      offPinch();
      el.removeEventListener('wheel', scroll);
    };
  }, [zoom]);
  useEffect(() => {
    if (samePicture(known.current, costume)) return;
    known.current = costume;
    board.current!.load(costume.data, costume.cx, costume.cy);
  }, [costume]);
  if (board.current) board.current.style = style;
  useEffect(() => {
    board.current!.style = style;
  }, [style]);

  const pick = (t: Tool) => {
    setTool(t);
    board.current!.setTool(t);
  };
  const restyle = (p: Partial<PaintStyle>) => {
    setStyle(p);
    board.current!.restyle(p);
  };
  const b = () => board.current!;
  const keys = {
    undo: () => b().travel(-1),
    redo: () => b().travel(1),
    copy: () => b().copy(),
    paste: () => {
      setTool('select');
      b().paste();
    },
    remove: () => b().remove(),
  };
  useShortcuts(keys);
  const chosen = board.current?.selected.length ?? 0;
  const brushy = tool === 'brush' || tool === 'eraser';
  return (
    <>
      <div className="paint-bar">
        <UndoButtons {...keys} />
        <ColorPick label={t('Fill')} value={style.fill} onChange={(fill) => restyle({ fill })} />
        {!brushy && <ColorPick label={t('Outline')} value={style.stroke} onChange={(stroke) => restyle({ stroke })} />}
        {!brushy && (
          <SizeField label={t('Width')} max={100} value={style.width} onChange={(width) => restyle({ width })} />
        )}
        {brushy && (
          <SizeField
            label={t('Size')}
            max={100}
            value={style.brush}
            onChange={(brush) => setStyle({ brush: Math.max(1, brush) })}
          />
        )}
        <span className="divider" />
        <IconButton icon="copy" label={t('Copy')} disabled={!chosen} onClick={keys.copy} />
        <IconButton icon="paste" label={t('Paste')} onClick={keys.paste} />
        <IconButton icon="trash" label={t('Delete')} onClick={keys.remove} />
        <IconButton icon="group" label={t('Group')} disabled={chosen < 2} onClick={() => b().group()} />
        <IconButton icon="ungroup" label={t('Ungroup')} disabled={!chosen} onClick={() => b().ungroup()} />
        <IconButton icon="front" label={t('Bring to front')} disabled={!chosen} onClick={() => b().arrange('front')} />
        <IconButton icon="back" label={t('Send to back')} disabled={!chosen} onClick={() => b().arrange('back')} />
        <IconButton icon="flip" label={t('Flip left to right')} onClick={() => b().flip(-1, 1)} />
        <IconButton icon="flip" className="quarter" label={t('Flip top to bottom')} onClick={() => b().flip(1, -1)} />
      </div>
      <div className="paint-body">
        <ToolColumn tools={TOOLS} tool={tool} onPick={pick} />
        <div className="board" ref={wrap}>
          <canvas ref={canvas} aria-label={t('Drawing area')} />
        </div>
      </div>
      <Zoom zoom={zoom} onChange={setZoom} />
    </>
  );
}

export const ZOOM = [0.5, 8] as const;
const clampZoom = (z: number) => Math.max(ZOOM[0], Math.min(ZOOM[1], z));

export function Zoom({
  zoom,
  onChange,
  range: [min, max] = ZOOM,
}: {
  zoom: number;
  onChange: (z: number) => void;
  range?: readonly [number, number];
}) {
  const { t } = useTranslation();
  return (
    <div className="zoom">
      <IconButton
        icon="zoomOut"
        label={t('Zoom out')}
        disabled={zoom <= min}
        onClick={() => onChange(Math.max(min, zoom / 1.5))}
      />
      <button type="button" onClick={() => onChange(1)}>
        {Math.round(zoom * 100)}%
      </button>
      <IconButton
        icon="zoomIn"
        label={t('Zoom in')}
        disabled={zoom >= max}
        onClick={() => onChange(Math.min(max, zoom * 1.5))}
      />
    </div>
  );
}
