import { expect, test } from 'bun:test';
import { familyOf } from './created.ts';

const family = {
  base: 'igor/1-x-feature',
  branch: 'igor/1-x-1',
  merges: [],
  parent: 1,
  slice: 1,
};

test('a family with every field is read back', () => {
  expect(familyOf(family)).toEqual(family);
});

test('a family without a parent is malformed', () => {
  expect(
    familyOf({
      ...family,
      parent: 'one',
    }),
  ).toBeUndefined();
});

test('a family with a bad branch, slice or merges is malformed', () => {
  for (const bad of [
    {
      branch: 1,
    },
    {
      slice: 'one',
    },
    {
      merges: [
        1,
      ],
    },
  ]) {
    expect(
      familyOf({
        ...family,
        ...bad,
      }),
    ).toBeUndefined();
  }
});
