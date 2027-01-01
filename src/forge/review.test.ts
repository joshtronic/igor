import { expect, test } from 'bun:test';
import { fakeGh, scratchRepo } from '../testing/index.ts';
import { reviewSnapshot } from './review.ts';

const feedback = [
  {
    body: 'Fix the empty state.',
    id: 70,
    state: 'CHANGES_REQUESTED',
  },
  {
    body: 'This assertion is brittle.',
    id: 71,
    pull_request_review_id: 70,
  },
  {
    body: 'Please include this too.',
    id: 72,
  },
];

function page(index: number): string {
  return JSON.stringify([
    feedback.slice(index, index + 1),
  ]);
}

test('GitHub review snapshots include requested-change comments', () => {
  const gh = fakeGh();
  const repo = scratchRepo();
  gh.reply(
    'repo view',
    JSON.stringify({
      nameWithOwner: 'someone/repo',
    }),
  );
  gh.reply(
    'pr view',
    JSON.stringify({
      reviewDecision: 'CHANGES_REQUESTED',
    }),
  );
  gh.reply('api repos-someone-repo-pulls-9-reviews', page(0));
  gh.reply('api repos-someone-repo-pulls-9-comments', page(1));
  gh.reply('api repos-someone-repo-issues-9-comments', page(2));
  const found = reviewSnapshot(gh.bin, repo, 9);
  expect(found).toMatchObject({
    decision: 'CHANGES_REQUESTED',
    ok: true,
  });
  if (!found.ok) {
    return;
  }
  expect(found.changes.map((note) => note.id)).toEqual([
    70,
    71,
    72,
  ]);
  expect(found.changes.map((note) => note.body)).toEqual([
    'Fix the empty state.',
    'This assertion is brittle.',
    'Please include this too.',
  ]);
});

test('GitHub review snapshots name failures to read the PR', () => {
  const gh = fakeGh();
  gh.fail('HTTP 401: bad credentials');
  const found = reviewSnapshot(gh.bin, scratchRepo(), 9);
  expect(found).toEqual({
    ok: false,
    out: 'HTTP 401: bad credentials',
  });
});
