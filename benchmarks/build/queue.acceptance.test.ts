import { expect, test } from 'bun:test';
import { next } from './queue.ts';

test('queue acceptance 1', () => {
  expect(next([])).toEqual(null);
});

test('queue acceptance 2', () => {
  expect(
    next([
      {
        blocked: true,
        id: 1,
        priority: 99,
      },
    ]),
  ).toEqual(null);
});

test('queue acceptance 3', () => {
  expect(
    next(
      Object.freeze([
        {
          blocked: false,
          id: 0,
          priority: -2,
        },
        {
          blocked: false,
          id: 1,
          priority: -2,
        },
      ]),
    ),
  ).toEqual(0);
});

test('queue acceptance 4', () => {
  expect(
    next([
      {
        blocked: true,
        id: 1,
        priority: 2,
      },
      {
        blocked: false,
        id: 2,
        priority: 1,
      },
    ]),
  ).toEqual(2);
});
