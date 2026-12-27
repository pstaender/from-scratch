import { create } from 'zustand';
import { detectLocale, i18n, isLocale, isRtl, type Locale } from '../i18n';

export const ACTIONS = ['run', 'save', 'download', 'fullscreen', 'newProject'] as const;
export type Action = (typeof ACTIONS)[number];
export type Shortcuts = Readonly<Record<Action, string>>;
/** `Mod` is Cmd on a Mac and Ctrl elsewhere. An empty text means no shortcut. */
export const DEFAULT_SHORTCUTS: Shortcuts = {
  run: 'Enter',
  save: 'Mod+S',
  download: 'Mod+Shift+S',
  fullscreen: 'F',
  newProject: 'Mod+N',
};

export const THEMES = ['light', 'dark', 'auto'] as const;
export type ThemeChoice = (typeof THEMES)[number];

export interface Settings {
  language: 'auto' | Locale;
  theme: ThemeChoice;
  autosave: boolean;
  /** Open the last project again at the start. */
  remember: boolean;
  /** How many projects this browser stores at most. With 0 none is ever written. */
  keep: number;
  /** Blur the pixels of enlarged pictures. */
  smooth: boolean;
  shortcuts: Shortcuts;
}
export const MAX_KEEP = 999;
const DEFAULTS: Settings = {
  language: 'auto',
  theme: 'light',
  autosave: true,
  remember: true,
  keep: 10,
  smooth: false,
  shortcuts: DEFAULT_SHORTCUTS,
};

/** In localStorage, because theme and language are needed before the first paint. index.html reads it too. */
const KEY = 'from-scratch-settings';
const inBrowser = typeof document !== 'undefined';

/** Takes what makes sense from stored data and fills the rest with defaults. */
export function cleanSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const keys = (r.shortcuts && typeof r.shortcuts === 'object' ? r.shortcuts : {}) as Partial<Record<Action, unknown>>;
  const flag = (x: unknown, or: boolean): boolean => (typeof x === 'boolean' ? x : or);
  return {
    language: isLocale(r.language) ? r.language : DEFAULTS.language,
    theme: THEMES.find((x) => x === r.theme) ?? DEFAULTS.theme,
    autosave: flag(r.autosave, DEFAULTS.autosave),
    remember: flag(r.remember, DEFAULTS.remember),
    keep: Number.isInteger(r.keep) ? Math.min(MAX_KEEP, Math.max(0, r.keep as number)) : DEFAULTS.keep,
    smooth: flag(r.smooth, DEFAULTS.smooth),
    shortcuts: Object.fromEntries(
      ACTIONS.map((a) => [a, typeof keys[a] === 'string' ? keys[a] : DEFAULT_SHORTCUTS[a]]),
    ) as Record<Action, string>,
  };
}

function read(): Settings {
  if (!inBrowser) return DEFAULTS;
  try {
    return cleanSettings(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return DEFAULTS;
  }
}

/** Never matches in browsers that do not know the feature, which leaves them light. */
const prefersDark = inBrowser ? matchMedia('(prefers-color-scheme: dark)') : null;

/** Works out what "auto" means right now and applies it to the page. */
function resolve(s: Settings): { locale: Locale; dark: boolean } {
  const locale = !inBrowser ? 'en' : s.language === 'auto' ? detectLocale(navigator.languages) : s.language;
  const dark = s.theme === 'dark' || (s.theme === 'auto' && !!prefersDark?.matches);
  void i18n.changeLanguage(locale);
  if (inBrowser) {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = isRtl() ? 'rtl' : 'ltr';
    root.dataset.theme = dark ? 'dark' : 'light';
  }
  return { locale, dark };
}

const start = read();
export const useSettings = create<Settings & { locale: Locale; dark: boolean }>(() => ({
  ...start,
  ...resolve(start),
}));

export function changeSettings(patch: Partial<Settings>): void {
  const { language, theme, autosave, remember, keep, smooth, shortcuts } = { ...useSettings.getState(), ...patch };
  const next: Settings = { language, theme, autosave, remember, keep, smooth, shortcuts };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch (e) {
    console.error('Settings could not be stored', e);
  }
  useSettings.setState({ ...next, ...resolve(next) });
}

if (inBrowser) {
  const again = () => useSettings.setState((s) => resolve(s));
  prefersDark?.addEventListener('change', again);
  addEventListener('languagechange', again);
}
