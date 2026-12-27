/** Key combinations as text, such as `Mod+Shift+S`. */
type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

const MODIFIERS = new Set([
  'Meta',
  'Control',
  'Alt',
  'Shift',
  'CapsLock',
  'AltGraph',
  'Dead',
  'Process',
  'Unidentified',
]);

/** The combination being pressed, or null while only modifiers are down. */
export function comboOf(e: KeyPress): string | null {
  // Cyrillic, Arabic and Alt-changed letters go by the position of the key.
  const byCode = /^(?:Key|Digit)(.)$/.exec(e.code)?.[1];
  const ascii = /^[\x21-\x7e]$/.test(e.key);
  const key =
    e.key === ' '
      ? 'Space'
      : byCode && (!ascii || e.altKey)
        ? byCode
        : e.key.length === 1
          ? e.key.toUpperCase()
          : e.key;
  if (MODIFIERS.has(key)) return null;
  return [e.metaKey || e.ctrlKey ? 'Mod' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key]
    .filter(Boolean)
    .join('+');
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function showCombo(combo: string, mac = isMac): string {
  if (!mac) return combo.replace('Mod', 'Ctrl');
  const signs: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧' };
  // "+" itself can be the key, so only split where a part follows.
  return combo
    .split(/\+(?=.)/)
    .map((p) => signs[p] ?? p)
    .join('');
}

export const UNDO = 'Mod+Z';
export const REDO = 'Mod+Shift+Z';

/** Editing keys, and keys that already work the editor's buttons and lists. */
const TAKEN = new Set([
  'Escape',
  'Space',
  'Tab',
  'Shift+Tab',
  'Backspace',
  'Delete',
  ...['Z', 'Shift+Z', 'Y', 'X', 'C', 'V', 'A'].map((k) => `Mod+${k}`),
]);
export const isUsable = (combo: string): boolean => !TAKEN.has(combo);

/** Tabs and windows: browsers act on these before the page sees them. */
const BROWSER = new Set(['N', 'T', 'W', 'Q', 'Shift+N', 'Shift+T', 'Shift+W'].map((k) => `Mod+${k}`));
export const browserKeeps = (combo: string): boolean => BROWSER.has(combo);

/** Whether plain typing should reach this element instead of us. */
export const editing = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement && !!el.closest('input, textarea, select, dialog, [contenteditable="true"]');
