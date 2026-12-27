import { describe, expect, it } from 'vitest';
import { englishNumbers, germanNumbers } from '../src/speech/numbers';
import { pieces } from '../src/speech/speech';

describe('speech', () => {
  it.each([
    ['12', 'zwölf'],
    ['0', 'null'],
    ['1', 'eins'],
    ['21', 'einundzwanzig'],
    ['17 und 70', 'siebzehn und siebzig'],
    ['101', 'einhunderteins'],
    ['345 Punkte', 'dreihundertfünfundvierzig Punkte'],
    ['1000', 'eintausend'],
    ['201999', 'zweihunderteintausendneunhundertneunundneunzig'],
    ['2000001', 'zwei Millionen eins'],
    ['1100000', 'eine Million einhunderttausend'],
    ['-3.5', 'minus drei Komma fünf'],
    ['3,14', 'drei Komma eins vier'],
    ['5-3', 'fünf-drei'],
    ['50%', 'fünfzig Prozent'],
    ['Es ist 12:30.', 'Es ist zwölf Uhr dreißig.'],
    ['1:00', 'ein Uhr'],
    ['Level3', 'Level drei'],
    ['Du hast 3.', 'Du hast drei.'],
    ['007', 'null null sieben'],
    ['keine Zahl', 'keine Zahl'],
  ])('writes out %s in German', (text, words) => expect(germanNumbers(text)).toBe(words));

  it.each([
    ['You have 345 points.', 'You have three hundred forty-five points.'],
    ['1234', 'one thousand two hundred thirty-four'],
    ['1000000', 'one million'],
    ['0', 'zero'],
    ['It is -4 degrees', 'It is minus four degrees'],
    ['3.05', 'three point zero five'],
    ['50% (20)', 'fifty percent (twenty)'],
    ['007', 'zero zero seven'],
    ['$5, 12:30, 1st, 5-3, 24/12', '$5, 12:30, 1st, 5-3, 24/12'],
    ['1,234', '1,234'],
  ])('writes out %s in English', (text, words) => expect(englishNumbers(text)).toBe(words));

  it('splits long texts at sentences and leaves out what has no sound', () => {
    const long = 'This is a rather long sentence, which certainly has more than sixty letters.';
    expect(pieces(`${long} Second. Third! ${long}`)).toEqual([long, `Second. Third! ${long}`]);
    expect(pieces('3.5 apples')).toEqual(['3.5 apples']);
    expect(pieces(' ... 🙂 ')).toEqual([]);
    expect(pieces('')).toEqual([]);
  });
});
