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

test('a failed review endpoint never yields partial feedback', () => {
  const gh = fakeGh();
  const repo = scratchRepo();
  gh.reply('repo view', '{}');
  expect(reviewSnapshot(gh.bin, repo, 9)).toMatchObject({
    ok: false,
  });
  gh.reply('repo view', '{"nameWithOwner":"a/b"}');
  gh.reply('pr view', 'null');
  expect(reviewSnapshot(gh.bin, repo, 9)).toMatchObject({
    ok: false,
  });
  for (const command of [
    'pr view',
    'api repos-a-b-pulls-9-reviews',
    'api repos-a-b-pulls-9-comments',
    'api repos-a-b-issues-9-comments',
  ]) {
    gh.reply(command, 'denied', 1);
    expect(reviewSnapshot(gh.bin, repo, 9)).toEqual({
      ok: false,
      out: 'denied',
    });
    gh.reply(command, command === 'pr view' ? '{}' : '[]');
  }
});

test('conversation notes keep links and ignore blank bodies', () => {
  const gh = fakeGh();
  gh.reply('repo view', '{"nameWithOwner":"a/b"}');
  gh.reply('pr view', '{}');
  gh.reply('api repos-a-b-pulls-9-reviews', '[]');
  gh.reply('api repos-a-b-pulls-9-comments', '[]');
  gh.reply(
    'api repos-a-b-issues-9-comments',
    '[{},{"id":1,"body":"details","html_url":"https://example.org"}]',
  );
  expect(reviewSnapshot(gh.bin, scratchRepo(), 9)).toEqual({
    changes: [
      {
        author: 'reviewer',
        body: 'details',
        id: 1,
        url: 'https://example.org',
      },
    ],
    decision: '',
    ok: true,
  });
});

test('without an aggregate decision only current requests count', () => {
  const gh = fakeGh();
  const repo = scratchRepo();
  gh.reply('repo view', '{"nameWithOwner":"a/b"}');
  gh.reply('pr view', '{"reviewDecision":null,"headRefOid":"new"}');
  gh.reply('api repos-a-b-pulls-9-comments', '[]');
  gh.reply('api repos-a-b-issues-9-comments', '[]');
  const reviews = [];
  for (const [sha, state, decision] of [
    [
      'old',
      'CHANGES_REQUESTED',
      '',
    ],
    [
      'new',
      'CHANGES_REQUESTED',
      'CHANGES_REQUESTED',
    ],
    [
      'new',
      'COMMENTED',
      'CHANGES_REQUESTED',
    ],
    [
      'new',
      'APPROVED',
      '',
    ],
  ]) {
    reviews.push({
      state,
      commit_id: sha,
      id: reviews.length + 1,
      user: {
        login: 'operator',
      },
    });
    gh.reply('api repos-a-b-pulls-9-reviews', JSON.stringify(reviews));
    expect(reviewSnapshot(gh.bin, repo, 9)).toMatchObject({
      decision,
    });
  }
});
