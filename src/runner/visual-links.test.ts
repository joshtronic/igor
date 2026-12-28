import { expect, test } from 'bun:test';
import { git } from '../testing/index.ts';
import { edits, opened, shaOf } from './pr-world.ts';
import { serve, visualAt } from './visual-world.ts';
import { createWorld } from './world.ts';

test('the PR shows each page before and after, kept on a branch', async () => {
  const world = createWorld();
  visualAt(
    world,
    [
      '/',
    ],
    serve,
  );
  await opened(world);
  const sha = shaOf(world);
  const kept = git(world.repo, 'ls-remote', 'origin', 'igor/evidence').slice(
    0,
    40,
  );
  const link = `https://github.com/someone/repo/blob/${kept}/1/${sha}`;
  expect(edits(world).at(-1)).toContain(
    `| \`/\` | <img src="${link}/before/1.png?raw=true" width="400"> | `
      + `<img src="${link}/after/1.png?raw=true" width="400"> | `
      + `<img src="${link}/after/1.gif?raw=true" width="400"> |`,
  );
  expect(edits(world).at(-1)).toContain(
    '| Visual | before and after of 1 page, below |',
  );
  git(world.repo, 'fetch', '-q', 'origin', 'igor/evidence');
  expect(git(world.repo, 'show', `FETCH_HEAD:1/${sha}/after/1.png`)).toMatch(
    /^shot of http:\/\/localhost:\d+\/$/,
  );
  expect(git(world.repo, 'show', `FETCH_HEAD:1/${sha}/after/1.gif`)).toBe(
    'gif of 2 frames',
  );
});
