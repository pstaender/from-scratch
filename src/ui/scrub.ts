import * as Blockly from 'blockly/core';

/**
 * Pressing on a number and moving up or down changes it. Works for every number field: inputs of the interface
 * and numbers in blocks, whether they are being typed into or not. Sideways still selects text or drags the block.
 */

/** So far the pointer may still mean something else. */
const THRESHOLD = 3;
const PIXELS_PER_STEP = 2;

let active = false;
/** For fields that otherwise wait until they are left. */
export const isScrubbing = (): boolean => active;

const isNumber = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text));

/** The number after moving `up` pixels. The last decimal place counts; Shift is ten times as fast, Alt as fine. */
export function scrubbed(from: string, up: number, { fast = false, fine = false } = {}): string {
  const decimals = (/\.(\d+)$/.exec(from.trim())?.[1]?.length ?? 0) + (fine ? 1 : 0);
  const steps = Math.trunc(up / PIXELS_PER_STEP) * (fast ? 10 : 1);
  return String(Number((Number(from) + steps * 10 ** -decimals).toFixed(decimals)));
}

interface Numeric {
  value: string;
  set: (value: string) => void;
  begin?: () => void;
  end?: () => void;
}

const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
function inputNumber(el: HTMLInputElement, e: PointerEvent): Numeric | null {
  if (el.disabled || el.readOnly) return null;
  const inBlock = el.classList.contains('blocklyHtmlInput');
  if (inBlock ? !isNumber(el.value) : el.type !== 'number' && el.inputMode !== 'decimal') return null;
  // The little arrows of the browser.
  if (el.type === 'number' && Math.abs(e.clientX - el.getBoundingClientRect().right) < 20) return null;
  const limit = (v: string): string => {
    const [min, max] = [el.min, el.max].map((x) => (x ? Number(x) : NaN)) as [number, number];
    if (Number(v) < min) return String(min);
    return Number(v) > max ? String(max) : v;
  };
  return {
    value: isNumber(el.value) ? el.value : isNumber(el.placeholder) ? el.placeholder : '0',
    set: (v) => {
      setNative.call(el, limit(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    // Ends the selection of text. In a block it would close the input.
    begin: () => !inBlock && el.blur(),
    end: () => (inBlock ? el.select() : el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))),
  };
}

function blockNumber(at: Element): Numeric | null {
  const slot = at.closest<SVGElement>('.slot_num, .slot_text');
  if (!slot || at.closest('.blocklyFlyout')) return null;
  const ws = Blockly.getMainWorkspace() as Blockly.WorkspaceSvg;
  const block = ws.getBlockById(slot.dataset.id ?? '');
  const field = block?.inputList[0]?.fieldRow[0];
  if (!block || !field || !block.isEditable()) return null;
  const value = String(field.getValue() ?? '');
  if (!isNumber(value) && (value || slot.matches('.slot_text'))) return null;
  return {
    value: value || '0',
    set: (v) => !block.isDisposed() && field.setValue(v),
    // Otherwise the block would be dragged along.
    begin: () => ws.cancelCurrentGesture(),
  };
}

export function listenForScrub(): () => void {
  let stop: (() => void) | null = null;
  const down = (e: PointerEvent) => {
    stop?.();
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || !(e.target instanceof Element)) return;
    const el = e.target;
    const number = el instanceof HTMLInputElement ? inputNumber(el, e) : blockNumber(el);
    if (!number) return;
    const { pointerId, clientX, clientY } = e;
    let last = number.value;
    const finish = () => {
      for (const [type, fn] of listeners) removeEventListener(type, fn as EventListener, true);
      stop = null;
      if (!active) return;
      number.end?.();
      active = false;
      document.body.classList.remove('scrubbing');
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointerId) return;
      const [x, up] = [Math.abs(m.clientX - clientX), clientY - m.clientY];
      if (!active) {
        if (Math.max(x, Math.abs(up)) < THRESHOLD) return;
        if (x >= Math.abs(up)) return finish();
        active = true;
        document.body.classList.add('scrubbing');
        number.begin?.();
      }
      m.preventDefault();
      m.stopPropagation();
      const next = scrubbed(number.value, up, { fast: m.shiftKey, fine: m.altKey });
      if (next !== last) number.set((last = next));
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== pointerId) return;
      if (active) {
        // Letting go elsewhere must not press what is there.
        const swallow = (c: Event) => c.stopPropagation();
        addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', swallow, true));
      }
      finish();
    };
    const listeners = [
      ['pointermove', move],
      ['pointerup', up],
      ['pointercancel', finish],
      ['blur', (b: Event) => b.target === window && finish()],
    ] as const;
    for (const [type, fn] of listeners) addEventListener(type, fn as EventListener, true);
    stop = finish;
  };
  addEventListener('pointerdown', down, true);
  return () => {
    stop?.();
    removeEventListener('pointerdown', down, true);
  };
}
