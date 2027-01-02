import { expect, test } from 'bun:test';
import { decision } from './reviews.ts';

test('reviews acceptance 1', () => {
  expect(
    decision(
      [
        {
          sha: 'b',
          state: 'APPROVED',
        },
      ],
      'a',
    ),
  ).toEqual(null);
});

test('reviews acceptance 2', () => {
  expect(
    decision(
      [
        {
          sha: 'a',
          state: 'CHANGES_REQUESTED',
        },
        {
          sha: 'a',
          state: 'COMMENTED',
        },
      ],
      'a',
    ),
  ).toEqual('CHANGES_REQUESTED');
});

test('reviews acceptance 3', () => {
  expect(
    decision(
      [
        {
          sha: 'a',
          state: 'APPROVED',
        },
        {
          sha: 'a',
          state: 'DISMISSED',
        },
      ],
      'a',
    ),
  ).toEqual(null);
});

test('reviews acceptance 4', () => {
  expect(
    decision(
      [
        {
          sha: 'a',
          state: 'APPROVED',
        },
        {
          sha: 'b',
          state: 'DISMISSED',
        },
      ],
      'a',
    ),
  ).toEqual('APPROVED');
});
