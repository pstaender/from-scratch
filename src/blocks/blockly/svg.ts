import * as Blockly from 'blockly/core';
import { isRtl } from '../../i18n';
import type { Note, Target } from '../../model/types';
import { toWorkspace } from './convert';
import { THEMES, defineBlocks } from './define';
import { withTarget } from './fields';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const PAD = 12;
const NOTE = { font: 15, line: 20, pad: 10 };

/** What makes up the shape of an element; classes, ids and roles are of no use outside of the editor. */
const SHAPE = ['transform', 'd', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'points'];
const PAINT = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin'];
const TEXT = ['font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline'];
const USUAL: Record<string, string> = {
  opacity: '1',
  'fill-opacity': '1',
  stroke: 'none',
  'stroke-width': '1px',
  'stroke-opacity': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'font-style': 'normal',
  'text-anchor': 'start',
  'dominant-baseline': 'auto',
};

const make = (name: string, attributes: Record<string, string | number>, text?: string): SVGElement => {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
};

/** Copies what is on the screen with its colours and fonts written into it, so it needs no style sheet. */
function copy(from: Element): SVGElement | null {
  if (from.localName === 'title') return make('title', {}, from.textContent ?? '');
  if (!(from instanceof SVGGraphicsElement) || from.localName === 'foreignObject') return null;
  const style = getComputedStyle(from);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null;
  const to = make(from.localName, {});
  for (const name of SHAPE) {
    const v = from.getAttribute(name);
    if (v !== null) to.setAttribute(name, v);
  }
  const href = from.getAttribute('href') ?? from.getAttributeNS(XLINK, 'href');
  if (href) to.setAttributeNS(XLINK, 'xlink:href', href);
  const group = from.localName === 'g';
  const isText = from instanceof SVGTextElement;
  for (const name of ['opacity', ...(group ? [] : PAINT), ...(isText ? TEXT : [])]) {
    const v = style.getPropertyValue(name);
    if (!v || v === USUAL[name]) continue;
    // Drawing programs do not know colours with transparency in them.
    const clear = /^rgba\((.+), ([\d.]+)\)$/.exec(v);
    if (clear?.[2] === '0') to.setAttribute(name, 'none');
    else if (clear) {
      to.setAttribute(name, `rgb(${clear[1]})`);
      to.setAttribute(`${name}-opacity`, clear[2]!);
    } else to.setAttribute(name, v);
  }
  if (isText) {
    to.textContent = from.textContent;
    // Where the font is missing, another one takes up the same room.
    const width = from.getComputedTextLength();
    if (width) {
      to.setAttribute('textLength', width.toFixed(2));
      to.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
    return to;
  }
  for (const child of from.children) {
    const c = copy(child);
    if (c) to.append(c);
  }
  return group && !to.childElementCount ? null : to;
}

/** Notes are text fields in the editor, which only browsers can show. Here they are plain lines of text. */
function drawNote(n: Note, font: string): SVGElement {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${NOTE.font}px ${font}`;
  const room = n.width - 2 * NOTE.pad;
  const lines = n.text.split('\n').flatMap((row) => {
    const out = [''];
    for (const word of row.split(' ')) {
      const longer = out.at(-1) ? `${out.at(-1)} ${word}` : word;
      if (out.at(-1) && ctx.measureText(longer).width > room) out.push(word);
      else out[out.length - 1] = longer;
    }
    return out;
  });
  const wide = Math.max(n.width, ...lines.map((l) => ctx.measureText(l).width + 2 * NOTE.pad));
  const high = Math.max(n.height, lines.length * NOTE.line + 2 * NOTE.pad);
  const rtl = isRtl();
  const g = make('g', { transform: `translate(${rtl ? -n.x - wide : n.x},${n.y})` });
  g.append(make('rect', { width: wide, height: high, rx: 4, fill: '#fff3b8', stroke: '#7a6420' }));
  const text = make('text', { 'font-family': font, 'font-size': NOTE.font, fill: '#3c4043' });
  if (rtl) for (const [k, v] of [['direction', 'rtl']] as const) text.setAttribute(k, v);
  lines.forEach((l, i) =>
    text.append(make('tspan', { x: rtl ? wide - NOTE.pad : NOTE.pad, y: NOTE.pad + NOTE.font + i * NOTE.line }, l)),
  );
  g.append(text);
  return g;
}

/** The drawing has to carry its pictures, in the one form that every program reads. */
async function embed(root: SVGElement): Promise<void> {
  const known = new Map<string, Promise<string>>();
  const load = async (url: string): Promise<string> => {
    const blob = await (await fetch(url)).blob();
    return new Promise((done, fail) => {
      const r = new FileReader();
      r.onload = () => done(r.result as string);
      r.onerror = () => fail(r.error ?? new Error(url));
      r.readAsDataURL(blob);
    });
  };
  for (const image of root.querySelectorAll('image')) {
    const url = image.getAttributeNS(XLINK, 'href');
    if (!url || /^data:[^,]*;base64,/.test(url)) continue;
    if (!known.has(url)) known.set(url, load(url));
    image.setAttributeNS(XLINK, 'xlink:href', await known.get(url)!);
  }
}

/** Draws all scripts and notes of a sprite or the stage as they lie in the editor, as an SVG file. */
export async function scriptsToSvg(target: Target): Promise<string> {
  defineBlocks();
  const host = document.createElement('div');
  host.inert = true;
  host.style.cssText = 'position:fixed;left:-9999px;top:0;width:1000px;height:800px;';
  document.body.append(host);
  const main = Blockly.common.getMainWorkspace();
  let ws: Blockly.WorkspaceSvg | null = null;
  let root: SVGElement;
  try {
    const made = (ws = Blockly.inject(host, {
      theme: THEMES.light,
      renderer: 'zelos',
      rtl: isRtl(),
      media: './blockly-media/',
      sounds: false,
      trashcan: false,
    }));
    withTarget(target, () => {
      const { workspaceComments: _notes, ...blocks } = toWorkspace(target, made);
      Blockly.Events.disable();
      try {
        Blockly.serialization.workspaces.load(blocks, made);
        Blockly.renderManagement.triggerQueuedRenders(made);
      } finally {
        Blockly.Events.enable();
      }
    });
    const canvas = made.getCanvas();
    canvas.setAttribute('transform', '');
    const drawing = copy(canvas) ?? make('g', {});
    const font = getComputedStyle(document.body).fontFamily;
    drawing.append(...target.notes.map((n) => drawNote(n, font)));
    // Measured in the page, with everything in its place.
    const page = make('svg', {}) as SVGSVGElement;
    page.append(drawing);
    host.append(page);
    const { x, y, width, height } = (drawing as SVGGraphicsElement).getBBox();
    const [w, h] = [Math.ceil(width + 2 * PAD), Math.ceil(height + 2 * PAD)];
    root = make('svg', { width: w, height: h, viewBox: `${Math.floor(x - PAD)} ${Math.floor(y - PAD)} ${w} ${h}` });
    root.append(drawing);
  } finally {
    ws?.dispose();
    host.remove();
    if (main) Blockly.common.setMainWorkspace(main);
  }
  await embed(root);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(root)}\n`;
}
