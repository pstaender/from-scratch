import { afterEach, describe, expect, it } from 'vitest';
import { closedMenu } from '../src/blocks/menus';
import { CATEGORIES } from '../src/blocks/palette';
import { SPECS } from '../src/blocks/spec';
import { LOCALES, dataName, detectLocale, i18n, isRtl, t, tb, type Locale } from '../src/i18n';
import en from '../src/i18n/locales/en.json';

const locales = Object.keys(LOCALES) as Locale[];
const holes = (s: string) => (s.match(/\{+#?\w+\}+|\n/g) ?? []).sort();

afterEach(() => void i18n.changeLanguage('en'));

describe('translations', () => {
  it.each(locales)('%s has every text, with all its placeholders', (l) => {
    for (const ns of ['ui', 'blocks'] as const) {
      const texts = i18n.getResourceBundle(l, ns) as Record<string, string>;
      expect(Object.keys(texts).sort()).toEqual(Object.keys(en[ns]).sort());
      for (const [key, text] of Object.entries(texts)) {
        expect(text.trim(), key).not.toBe('');
        // A name may be repeated in one language and not in another, but none may go missing.
        expect([...new Set(holes(text))], key).toEqual([...new Set(holes(key))]);
      }
    }
  });
  it('covers the block vocabulary', () => {
    const words = [
      ...Object.values(CATEGORIES).map((c) => c.name),
      ...SPECS.map((s) => s.text).filter((x) => /[a-z]{2}/.test(x.replace(/\{.*?\}/g, ''))),
      ...SPECS.flatMap((s) => Object.values(s.args))
        .flatMap((a) => ('menu' in a && a.menu !== 'font' ? (closedMenu(a.menu) ?? []) : []))
        .filter((w) => w.length > 1 && !/^(a?(sin|cos|tan)|ln|log|e \^|10 \^)$/.test(w)),
    ];
    expect(words.filter((w) => !Object.hasOwn(en.blocks, w))).toEqual([]);
  });
  it('switches at once and leaves unknown names alone', () => {
    void i18n.changeLanguage('de');
    expect(t('Delete {{name}}', { name: 'A & <B>' })).toBe('A & <B> löschen');
    expect(tb('say {MESSAGE}')).toBe('sage {MESSAGE}');
    expect(tb('constructor')).toBe('constructor');
    expect([dataName('my variable'), dataName('score')]).toEqual(['meine Variable', 'score']);
    void i18n.changeLanguage('ar');
    expect(isRtl()).toBe(true);
  });
  it('detects the language of the browser', () => {
    expect(detectLocale(['de-AT', 'en'])).toBe('de');
    expect(detectLocale(['ja', 'uk-UA'])).toBe('uk');
    expect(detectLocale(['ja'])).toBe('en');
  });
});
