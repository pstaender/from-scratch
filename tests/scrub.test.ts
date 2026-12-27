import { beforeAll, expect, it, vi } from 'vitest';

let scrubbed: typeof import('../src/ui/scrub').scrubbed;
beforeAll(async () => {
  class Input {
    get value() {
      return '';
    }
    set value(_: string) {}
  }
  vi.stubGlobal('HTMLInputElement', Input);
  ({ scrubbed } = await import('../src/ui/scrub'));
});

it('counts in the last decimal place', () => {
  expect([scrubbed('10', 20), scrubbed('10', -30), scrubbed('0.5', 6), scrubbed('0.1', 4)]).toEqual([
    '20',
    '-5',
    '0.8',
    '0.3',
  ]);
  expect([scrubbed('10', 1), scrubbed('-1', 2)]).toEqual(['10', '0']);
});
it('is faster with Shift and finer with Alt', () => {
  expect(scrubbed('10', 4, { fast: true })).toBe('30');
  expect(scrubbed('1', 4, { fine: true })).toBe('1.2');
});
