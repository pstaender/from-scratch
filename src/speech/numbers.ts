/** The voices stumble over digits, so numbers are written out before they get the text. */

// ---- German ----

const SMALL =
  'null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(
    ' ',
  );
const TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];
const LARGE: [size: number, one: string, many: string][] = [
  [1e9, 'eine Milliarde', 'Milliarden'],
  [1e6, 'eine Million', 'Millionen'],
];

/** `ein` instead of `eins`, as in "einhundert" and "einundzwanzig". */
const inside = (n: number): string => (n === 1 ? 'ein' : whole(n));

function whole(n: number): string {
  for (const [size, one, many] of LARGE)
    if (n >= size) {
      const count = Math.floor(n / size);
      const rest = n % size;
      return `${count === 1 ? one : `${whole(count)} ${many}`}${rest ? ` ${whole(rest)}` : ''}`;
    }
  if (n >= 1000) {
    const count = Math.floor(n / 1000);
    // 201000 is "zweihunderteintausend".
    return `${whole(count).replace(/eins$/, 'ein')}tausend${n % 1000 ? whole(n % 1000) : ''}`;
  }
  if (n >= 100) return `${inside(Math.floor(n / 100))}hundert${n % 100 ? whole(n % 100) : ''}`;
  if (n < 20) return SMALL[n]!;
  return `${n % 10 ? `${inside(n % 10)}und` : ''}${TENS[Math.floor(n / 10)]}`;
}

const digits = (s: string): string => [...s].map((d) => SMALL[Number(d)]).join(' ');

export const germanNumbers = (text: string): string =>
  text
    .replace(/\b(\d{1,2}):(\d\d)\b(?!:)/g, (_, h: string, m: string) => `${h} Uhr${Number(m) ? ` ${Number(m)}` : ''}`)
    .replace(/(\d)\s*%/g, '$1 Prozent')
    .replace(/(^|[\s(])[-−](?=\d)/g, '$1minus ')
    .replace(/(\p{L})?(\d+)(?:[.,](\d+))?(\p{L})?/gu, (_, before = '', n: string, part = '', after = '') => {
      const said = n.length > 12 || /^0\d/.test(n) ? digits(n) : whole(Number(n));
      return `${before}${before && ' '}${said}${part && ` Komma ${digits(part)}`}${after && ' '}${after}`;
    })
    .replace(/\beins Uhr\b/g, 'ein Uhr');

// ---- English ----

const EN_SMALL =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const EN_LARGE: [size: number, name: string][] = [
  [1e9, 'billion'],
  [1e6, 'million'],
  [1000, 'thousand'],
  [100, 'hundred'],
];

function english(n: number): string {
  for (const [size, name] of EN_LARGE)
    if (n >= size) return `${english(Math.floor(n / size))} ${name}${n % size ? ` ${english(n % size)}` : ''}`;
  if (n < 20) return EN_SMALL[n]!;
  return `${EN_TENS[Math.floor(n / 10)]}${n % 10 ? `-${EN_SMALL[n % 10]}` : ''}`;
}
const englishDigits = (s: string): string => [...s].map((d) => EN_SMALL[Number(d)]).join(' ');

/** Only plain numbers: times, dates, prices and the like are left to the speech engine, which knows them. */
export const englishNumbers = (text: string): string =>
  text.replace(
    /(?<![\p{L}\d$€£:/.,-])([-−]?)(\d+)(?:\.(\d+))?(\s?%)?(?![\p{L}\d:/-]|[.,]\d)/gu,
    (_, minus: string, n: string, part = '', percent = '') => {
      const said = n.length > 12 || /^0\d/.test(n) ? englishDigits(n) : english(Number(n));
      return `${minus && 'minus '}${said}${part && ` point ${englishDigits(part)}`}${percent && ' percent'}`;
    },
  );
