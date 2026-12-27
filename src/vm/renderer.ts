import { STAGE_H, STAGE_W, type Costume } from '../model/types';
import type { Actor, EffectName, ShownText } from './actor';
import { cssFont } from './fonts';
import { costumeImage, staysSharp } from './images';
import { clamp, hsvToRgb, rgbToHsv, type Rgb } from './values';

type Ctx = CanvasRenderingContext2D;
/** Drawing resolution relative to stage units, for the pen and at least for the stage. */
const SCALE = 2;

const canvas = (w: number, h: number): [HTMLCanvasElement, Ctx] => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
};

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Breaks a text into lines, between words where possible. */
function wrap(ctx: Ctx, text: string, max: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(?<=\s)/)) {
      if (line && ctx.measureText(line + word.trimEnd()).width > max) {
        lines.push(line);
        line = '';
      }
      line += word;
      while (ctx.measureText(line).width > max) {
        let n = line.length;
        while (n > 1 && ctx.measureText(line.slice(0, n)).width > max) n--;
        lines.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    lines.push(line);
  }
  return lines;
}

export class Renderer {
  private readonly pen = canvas(STAGE_W * SCALE, STAGE_H * SCALE);
  /** Collision scratch pads at 1:1 stage resolution. */
  private readonly padA = canvas(STAGE_W, STAGE_H);
  private readonly padB = canvas(STAGE_W, STAGE_H);
  private readonly effectCache = new WeakMap<Actor, { key: string; image: HTMLCanvasElement }>();
  /** What was shown last, for as long as the picture of a new costume is still loading. */
  private readonly shownLast = new WeakMap<Actor, { costume: Costume; image: CanvasImageSource }>();
  private view: Ctx | null = null;
  /** Pixels per stage unit on the screen, more than `SCALE` in full screen. */
  private scale = SCALE;
  /** Blur the pixels of enlarged pictures. Set by the app from the settings. */
  smooth = false;
  dirty = true;

  attach(c: HTMLCanvasElement | null): void {
    this.view = c?.getContext('2d') ?? null;
    this.resize(0);
  }
  /** Draws as many pixels as the stage has on the screen, so that the browser has nothing to enlarge. */
  resize(width: number): void {
    if (!this.view) return;
    const { canvas: c } = this.view;
    const w = Math.round(clamp(width, STAGE_W * SCALE, STAGE_W * 6));
    if (c.width !== w) {
      c.width = w;
      c.height = Math.round((w * STAGE_H) / STAGE_W);
    }
    this.scale = w / STAGE_W;
    this.dirty = true;
  }

  // ---- costumes ----

  private image(a: Actor, plain = false): CanvasImageSource | null {
    const costume = a.currentCostume;
    if (!costume) return null;
    const img = costumeImage(costume, () => (this.dirty = true));
    if (!img) return null;
    const { ghost: _ghost, ...pixel } = a.effects;
    if (plain || Object.values(pixel).every((v) => !v)) return img;
    const key = `${costume.id}:${costume.data.length}:${JSON.stringify(pixel)}:${this.smooth}`;
    const hit = this.effectCache.get(a);
    if (hit?.key === key) return hit.image;
    const image = applyEffects(img, costume, a.effects, this.smooth);
    this.effectCache.set(a, { key, image });
    return image;
  }

  /** Draws into a context that is already in stage units with the origin at the top left. */
  private drawActor(ctx: Ctx, a: Actor, plain = false): void {
    let costume = a.currentCostume;
    let img = this.image(a, plain);
    if (costume && img) this.shownLast.set(a, { costume, image: img });
    else if (costume) {
      const last = this.shownLast.get(a);
      if (last) ({ costume, image: img } = last);
    }
    if (!costume || !img || !costume.width || !costume.height) return;
    const wide = costumeImage(costume)?.naturalWidth ?? 0;
    const shown = costume.width * (a.def.isStage ? 1 : a.size / 100) * ctx.getTransform().a;
    ctx.save();
    ctx.translate(STAGE_W / 2 + a.x, STAGE_H / 2 - a.y);
    if (!a.def.isStage) {
      if (a.rotationStyle === 'all around') ctx.rotate(((a.direction - 90) * Math.PI) / 180);
      const flip = a.rotationStyle === 'left-right' && a.direction < 0 ? -1 : 1;
      ctx.scale((flip * a.size) / 100, a.size / 100);
    }
    if (!plain) ctx.globalAlpha = clamp(1 - a.effects.ghost / 100, 0, 1);
    ctx.imageSmoothingEnabled = !staysSharp(costume, shown / wide, this.smooth);
    // Very fine pictures would flicker and look jagged when they are scaled down in one simple step.
    if (!plain && img instanceof HTMLImageElement && img.naturalWidth > costume.width * 4)
      ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -costume.cx, -costume.cy, costume.width, costume.height);
    ctx.restore();
  }

  /** Bounds in stage coordinates (y up). */
  bounds(a: Actor): Box {
    const c = a.currentCostume;
    if (!c) return { left: a.x, right: a.x, top: a.y, bottom: a.y };
    const s = a.size / 100;
    const angle = a.rotationStyle === 'all around' ? ((a.direction - 90) * Math.PI) / 180 : 0;
    const flip = a.rotationStyle === 'left-right' && a.direction < 0 ? -1 : 1;
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [px, py] of [
      [0, 0],
      [c.width, 0],
      [0, c.height],
      [c.width, c.height],
    ] as const) {
      const dx = (px - c.cx) * s * flip;
      const dy = (py - c.cy) * s;
      xs.push(a.x + dx * Math.cos(angle) - dy * Math.sin(angle));
      ys.push(a.y - (dx * Math.sin(angle) + dy * Math.cos(angle)));
    }
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.max(...ys), bottom: Math.min(...ys) };
  }

  // ---- frame ----

  draw(actors: readonly Actor[]): void {
    const ctx = this.view;
    if (!ctx) return;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.scene(ctx, actors);
    // Also for hidden sprites, so a sprite can be nothing but its text.
    for (const a of actors) if (a.text) this.drawText(ctx, a.text);
    for (const a of actors) if (a.bubble && a.visible) this.drawBubble(ctx, a);
    this.dirty = false;
  }

  private scene(ctx: Ctx, actors: readonly Actor[], skip?: Actor): void {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    actors.forEach((a, i) => {
      if (a !== skip && (a.visible || a.def.isStage)) this.drawActor(ctx, a);
      if (i === 0) ctx.drawImage(this.pen[0], 0, 0, STAGE_W, STAGE_H);
    });
  }

  private drawText(ctx: Ctx, { text, x: left, y: up, font, style, size, color, align, effect }: ShownText): void {
    ctx.save();
    ctx.font = cssFont(font, style, size);
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const lines = wrap(ctx, text.slice(0, 1000), STAGE_W - 16).map((l) => l.trimEnd());
    const height = size * 1.25;
    const [x, y] = [STAGE_W / 2 + left, STAGE_H / 2 - up];
    const paint = (outline: boolean) =>
      lines.forEach((l, i) => {
        const at = y + (i - (lines.length - 1) / 2) * height;
        if (outline) ctx.strokeText(l, x, at);
        else ctx.fillText(l, x, at);
        if (style !== 'strikethrough') return;
        const w = ctx.measureText(l).width;
        const bar = [x - w * { left: 0, center: 0.5, right: 1 }[align], at - size * 0.03, w, size * 0.07] as const;
        if (outline) ctx.strokeRect(...bar);
        else ctx.fillRect(...bar);
      });
    ctx.fillStyle = color;
    if (effect === 'white border') {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.max(3, size * 0.18);
      paint(true);
    } else if (effect === 'drop shadow') {
      // Shadows are measured in canvas pixels.
      ctx.shadowColor = '#00000080';
      ctx.shadowBlur = size * 0.1 * this.scale;
      ctx.shadowOffsetX = ctx.shadowOffsetY = Math.max(1, size * 0.06) * this.scale;
      paint(false);
      ctx.shadowColor = 'transparent';
    }
    paint(false);
    ctx.restore();
  }

  private drawBubble(ctx: Ctx, a: Actor): void {
    const { text, think } = a.bubble!;
    ctx.font = '500 14px "Inter Variable", system-ui, "Segoe UI", sans-serif';
    const lines = wrap(ctx, text.slice(0, 330), 170);
    const w = Math.max(44, ...lines.map((l) => ctx.measureText(l).width)) + 20;
    const h = lines.length * 18 + 16;
    const b = this.bounds(a);
    const right = STAGE_W / 2 + b.right + w < STAGE_W;
    const x = clamp(right ? STAGE_W / 2 + b.right : STAGE_W / 2 + b.left - w, 2, STAGE_W - w - 2);
    const y = clamp(STAGE_H / 2 - b.top - h, 2, STAGE_H - h - 12);
    const tail = right ? x + 16 : x + w - 16;
    const dir = right ? -1 : 1;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#00000040';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.stroke();
    ctx.fill();
    ctx.beginPath();
    if (think) {
      ctx.arc(tail, y + h + 4, 4, 0, 7);
      ctx.moveTo(tail + dir * 7 + 2.5, y + h + 10);
      ctx.arc(tail + dir * 7, y + h + 10, 2.5, 0, 7);
      ctx.stroke();
      ctx.fill();
    } else {
      ctx.moveTo(tail - 6, y + h - 1);
      ctx.lineTo(tail + dir * 9, y + h + 10);
      ctx.lineTo(tail + 6, y + h - 1);
      ctx.stroke();
      ctx.fill();
    }
    ctx.fillStyle = '#2b2d30';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, x + 10, y + 17 + i * 18));
  }

  // ---- pen ----

  penClear(): void {
    this.pen[1].clearRect(0, 0, STAGE_W * SCALE, STAGE_H * SCALE);
    this.dirty = true;
  }
  penLine(a: Actor, x0: number, y0: number, x1: number, y1: number): void {
    const ctx = this.pen[1];
    const { color, saturation, brightness, transparency, size } = a.pen;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.strokeStyle = `rgb(${hsvToRgb([(color % 100) / 100, saturation / 100, brightness / 100]).join(' ')} / ${1 - transparency / 100})`;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(STAGE_W / 2 + x0, STAGE_H / 2 - y0);
    // A zero-length line still has to leave a dot.
    ctx.lineTo(STAGE_W / 2 + x1 + (x0 === x1 && y0 === y1 ? 0.01 : 0), STAGE_H / 2 - y1);
    ctx.stroke();
    this.dirty = true;
  }
  stamp(a: Actor): void {
    const ctx = this.pen[1];
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    this.drawActor(ctx, a);
    this.dirty = true;
  }

  // ---- sensing ----

  /** The part of the stage an actor covers, in canvas pixels; null when it is off stage. */
  private area(a: Actor): [x: number, y: number, w: number, h: number] | null {
    const b = this.bounds(a);
    const x0 = clamp(Math.floor(STAGE_W / 2 + b.left), 0, STAGE_W);
    const x1 = clamp(Math.ceil(STAGE_W / 2 + b.right), 0, STAGE_W);
    const y0 = clamp(Math.floor(STAGE_H / 2 - b.top), 0, STAGE_H);
    const y1 = clamp(Math.ceil(STAGE_H / 2 - b.bottom), 0, STAGE_H);
    return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
  }

  private pixels(pad: Ctx, area: [number, number, number, number], draw: () => void): Uint8ClampedArray {
    pad.setTransform(1, 0, 0, 1, 0, 0);
    pad.clearRect(...area);
    pad.save();
    pad.beginPath();
    pad.rect(...area);
    pad.clip();
    draw();
    pad.restore();
    return pad.getImageData(...area).data;
  }

  touchingActors(a: Actor, others: readonly Actor[]): boolean {
    if (!a.visible) return false;
    const box = this.bounds(a);
    const near = others.filter((o) => {
      if (o === a || !o.visible) return false;
      const b = this.bounds(o);
      return b.left < box.right && b.right > box.left && b.bottom < box.top && b.top > box.bottom;
    });
    const area = near.length ? this.area(a) : null;
    if (!area) return false;
    const mine = this.pixels(this.padA[1], area, () => this.drawActor(this.padA[1], a, true));
    const theirs = this.pixels(this.padB[1], area, () => near.forEach((o) => this.drawActor(this.padB[1], o, true)));
    for (let i = 3; i < mine.length; i += 4) if (mine[i]! > 20 && theirs[i]! > 20) return true;
    return false;
  }

  touchingPoint(a: Actor, x: number, y: number): boolean {
    const px = Math.floor(STAGE_W / 2 + x);
    const py = Math.floor(STAGE_H / 2 - y);
    if (px < 0 || py < 0 || px >= STAGE_W || py >= STAGE_H) return false;
    return this.pixels(this.padA[1], [px, py, 1, 1], () => this.drawActor(this.padA[1], a, true))[3]! > 20;
  }

  /** Does the actor (or just its pixels of colour `mine`) sit on top of `color`? */
  touchingColor(a: Actor, actors: readonly Actor[], color: Rgb, mine?: Rgb): boolean {
    const area = this.area(a);
    if (!area) return false;
    const self = this.pixels(this.padA[1], area, () => this.drawActor(this.padA[1], a, true));
    const scene = this.pixels(this.padB[1], area, () => this.scene(this.padB[1], actors, a));
    const close = (d: Uint8ClampedArray, i: number, c: Rgb) =>
      Math.abs(d[i]! - c[0]) < 8 && Math.abs(d[i + 1]! - c[1]) < 8 && Math.abs(d[i + 2]! - c[2]) < 16;
    for (let i = 0; i < self.length; i += 4)
      if (self[i + 3]! > 20 && (!mine || close(self, i, mine)) && close(scene, i, color)) return true;
    return false;
  }
}

/** Per-pixel graphic effects. Runs only when an effect changes; the result is cached by the caller. */
function applyEffects(
  img: HTMLImageElement,
  costume: Costume,
  fx: Record<EffectName, number>,
  smooth: boolean,
): HTMLCanvasElement {
  const { width: w, height: h } = costume;
  // Backdrops can be far larger than the stage.
  const scale = Math.min(1.5, 1620 / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const [, srcCtx] = canvas(width, height);
  const [out, outCtx] = canvas(width, height);
  srcCtx.imageSmoothingEnabled = !staysSharp(costume, width / img.naturalWidth, smooth);
  srcCtx.drawImage(img, 0, 0, width, height);
  const src = srcCtx.getImageData(0, 0, width, height).data;
  const dst = outCtx.createImageData(width, height);
  const d = dst.data;

  const mosaic = clamp(Math.round((Math.abs(fx.mosaic) + 10) / 10), 1, 512);
  const pixel = (Math.abs(fx.pixelate) / 10) * scale;
  const whirl = (-fx.whirl * Math.PI) / 180;
  const fish = Math.max(0, (fx.fisheye + 100) / 100);
  const hue = (((fx.color / 200) % 1) + 1) % 1;
  const bright = (clamp(fx.brightness, -100, 100) / 100) * 255;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let u = (((x + 0.5) / width) * mosaic) % 1;
      let v = (((y + 0.5) / height) * mosaic) % 1;
      if (pixel > 1) {
        u = clamp(((Math.floor((u * width) / pixel) + 0.5) * pixel) / width, 0, 0.999);
        v = clamp(((Math.floor((v * height) / pixel) + 0.5) * pixel) / height, 0, 0.999);
      }
      if (whirl) {
        const ox = u - 0.5;
        const oy = v - 0.5;
        const f = Math.max(0, 1 - Math.hypot(ox, oy) * 2);
        const t = whirl * f * f;
        u = 0.5 + ox * Math.cos(t) - oy * Math.sin(t);
        v = 0.5 + ox * Math.sin(t) + oy * Math.cos(t);
      }
      if (fish !== 1) {
        const ox = (u - 0.5) * 2;
        const oy = (v - 0.5) * 2;
        const r = Math.hypot(ox, oy);
        if (r > 0 && r < 1) {
          const k = r ** fish / r;
          u = 0.5 + (ox * k) / 2;
          v = 0.5 + (oy * k) / 2;
        }
      }
      const sx = clamp(Math.floor(u * width), 0, width - 1);
      const sy = clamp(Math.floor(v * height), 0, height - 1);
      const i = (sy * width + sx) * 4;
      const o = (y * width + x) * 4;
      let rgb: Rgb = [src[i]!, src[i + 1]!, src[i + 2]!];
      if (hue) {
        const hsv = rgbToHsv(rgb);
        // Greys have no hue to turn, so give them a little colour first.
        if (hsv[2] < 0.11) {
          hsv[1] = 1;
          hsv[2] = 0.11;
        } else if (hsv[1] < 0.09) hsv[1] = 0.09;
        hsv[0] = (hsv[0] + hue) % 1;
        rgb = hsvToRgb(hsv);
      }
      d[o] = rgb[0] + bright;
      d[o + 1] = rgb[1] + bright;
      d[o + 2] = rgb[2] + bright;
      d[o + 3] = src[i + 3]!;
    }
  }
  outCtx.putImageData(dst, 0, 0);
  return out;
}
