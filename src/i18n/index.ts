import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ar from './locales/ar.json';
import de from './locales/de.json';
import en from './locales/en.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import ru from './locales/ru.json';
import tr from './locales/tr.json';
import uk from './locales/uk.json';

/** Every language by its own name, so people find theirs whatever is set now. */
export const LOCALES = {
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  tr: 'Türkçe',
  uk: 'Українська',
  ru: 'Русский',
  ar: 'العربية',
} as const;
export type Locale = keyof typeof LOCALES;
/** Keys are the English texts themselves. */
export type Text = keyof typeof en.ui;

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'ui';
    keySeparator: false;
    nsSeparator: false;
    resources: typeof en;
  }
}

// All languages are part of the app, so switching works offline and at once.
void i18n.use(initReactI18next).init({
  resources: { en, de, fr, es, tr, uk, ru, ar },
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'ui',
  ns: ['ui', 'blocks'],
  keySeparator: false,
  nsSeparator: false,
  initAsync: false,
  // React and the DOM APIs we use escape text themselves.
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});
export { i18n };

/** For code outside of components; those use `useTranslation`, which follows a change of language. */
export const t = i18n.t;
/** Text on blocks: labels with their `{SLOTS}`, dropdown entries and category names. Unknown text stays as it is. */
export const tb = (text: string): string =>
  Object.hasOwn(en.blocks, text) ? i18n.t(text as keyof typeof en.blocks, { ns: 'blocks' }) : text;

/** The variable every project starts with is stored in English like all names, but shown in the chosen language. */
export const dataName = (name: string): string => (name === 'my variable' ? t(name) : name);

/** The stage is translated until somebody gives it a name of its own. */
export const targetName = (x: { isStage: boolean; name: string }): string =>
  x.isStage && x.name === 'Stage' ? t('Stage') : x.name;

export const isLocale = (x: unknown): x is Locale => typeof x === 'string' && Object.hasOwn(LOCALES, x);
export const isRtl = (): boolean => i18n.dir() === 'rtl';

/** The first of the browser's languages that we speak, or English. */
export const detectLocale = (wanted: readonly string[]): Locale =>
  wanted.map((l) => l.toLowerCase().split('-')[0]).find(isLocale) ?? 'en';
