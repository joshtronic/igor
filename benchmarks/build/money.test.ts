import { expect, test } from 'bun:test';
import { total } from './money.ts';

test('money baseline 1', () => {
  expect(
    total([
      {
        cents: 100,
        discount: 1_000,
      },
    ]),
  ).toEqual(90);
});
