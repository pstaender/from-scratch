import { expect, it } from 'vitest';
import { decimalPoint } from '../src/vm/values';

it.each([
  ['0,1', '0.1'],
  [',5', '.5'],
  ['-2,', '-2.'],
  ['0.1', '0.1'],
  ['12', '12'],
  ['1.234,5', '1234.5'],
  ['1,234.5', '1234.5'],
  ['1,000,000', '1000000'],
])('reads %s as %s', (typed, expected) => {
  expect(decimalPoint(typed)).toBe(expected);
});
