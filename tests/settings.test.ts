import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS, cleanSettings } from '../src/store/settings';
import { comboOf, showCombo } from '../src/ui/keys';

const press = (
  key: string,
  code: string,
  mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {},
) => comboOf({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe('settings', () => {
  it('starts with the defaults', () => {
    expect(cleanSettings({})).toEqual({
      language: 'auto',
      theme: 'light',
      autosave: true,
      remember: true,
      keep: 10,
      smooth: false,
      shortcuts: DEFAULT_SHORTCUTS,
    });
  });
  it('drops values that make no sense and keeps the rest', () => {
    const s = cleanSettings({
      language: 'xx',
      theme: 'dark',
      autosave: 'no',
      shortcuts: { save: 'Alt+S', fullscreen: '', evil: 1 },
    });
    expect(s).toMatchObject({ language: 'auto', theme: 'dark', autosave: true });
    expect(s.shortcuts).toEqual({ ...DEFAULT_SHORTCUTS, save: 'Alt+S', fullscreen: '' });
    expect(cleanSettings(null).remember).toBe(true);
    expect([0, 25, -3, 5000, 2.5, '7'].map((keep) => cleanSettings({ keep }).keep)).toEqual([0, 25, 0, 999, 10, 10]);
  });
});

describe('key combinations', () => {
  it('treats Cmd and Ctrl alike', () => {
    expect(press('s', 'KeyS', { metaKey: true })).toBe('Mod+S');
    expect(press('S', 'KeyS', { ctrlKey: true, shiftKey: true })).toBe('Mod+Shift+S');
    expect(press('f', 'KeyF')).toBe('F');
    expect(press('Shift', 'ShiftLeft', { shiftKey: true })).toBeNull();
  });
  it('works on keyboards with other letters', () => {
    expect(press('ы', 'KeyS', { ctrlKey: true })).toBe('Mod+S');
    expect(press('ƒ', 'KeyF', { altKey: true })).toBe('Alt+F');
    // Dvorak: the letter counts, not the position.
    expect(press('s', 'Semicolon', { ctrlKey: true })).toBe('Mod+S');
  });
  it('shows them the way the system does', () => {
    expect(showCombo('Mod+Shift+S', true)).toBe('⌘⇧S');
    expect(showCombo('Mod+Shift+S', false)).toBe('Ctrl+Shift+S');
  });
});
