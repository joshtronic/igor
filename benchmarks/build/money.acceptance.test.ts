import { expect, test } from 'bun:test';
import { total } from './money.ts';

test('money acceptance 1', () => {
  expect(total([])).toEqual(0);
});

test('money acceptance 2', () => {
  expect(
    total(
      Array(3).fill({
        cents: 1,
        discount: 5_000,
      }),
    ),
  ).toEqual(2);
});

test('money acceptance 3', () => {
  expect(
    total([
      {
        cents: 7,
        discount: 10_000,
      },
      {
        cents: 1,
        discount: 5_000,
      },
    ]),
  ).toEqual(1);
});

test('money acceptance 4', () => {
  expect(
    total(
      Array(10).fill({
        cents: 1,
        discount: 9_000,
      }),
    ),
  ).toEqual(1);
});
