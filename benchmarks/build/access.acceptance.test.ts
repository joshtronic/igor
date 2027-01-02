import { expect, test } from 'bun:test';
import { isAllowed } from './access.ts';

test('access acceptance 1', () => {
  expect(
    isAllowed(
      [
        {
          active: true,
          role: 'read',
          workspace: 'a',
        },
        {
          active: true,
          role: 'edit',
          workspace: 'b',
        },
      ],
      'a',
      'edit',
    ),
  ).toEqual(false);
});

test('access acceptance 2', () => {
  expect(
    isAllowed(
      [
        {
          active: false,
          role: 'edit',
          workspace: 'a',
        },
      ],
      'a',
      'edit',
    ),
  ).toEqual(false);
});

test('access acceptance 3', () => {
  expect(
    isAllowed(
      [
        {
          active: 'yes',
          role: 'edit',
          workspace: 'a',
        },
      ],
      'a',
      'edit',
    ),
  ).toEqual(false);
});

test('access acceptance 4', () => {
  expect(
    isAllowed(
      Object.freeze([
        Object.freeze({
          active: true,
          role: 'edit',
          workspace: 'a',
        }),
      ]),
      'a',
      'edit',
    ),
  ).toEqual(true);
});
