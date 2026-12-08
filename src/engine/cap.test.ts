import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { capHook } from './cap.ts';

function lines(n: number): string {
  return `${Array.from(
    {
      length: n,
    },
    (_, i) => `line ${i}`,
  ).join('\n')}\n`;
}

function edit(cap: number): ReturnType<typeof Bun.spawnSync> {
  const repo = scratchRepo();
  const base = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(repo, 'new.txt'), lines(5));
  writeFileSync(join(repo, 'bun.lock'), lines(50));
  return Bun.spawnSync(
    [
      'sh',
      '-c',
      capHook(base, cap),
    ],
    {
      cwd: repo,
      stderr: 'pipe',
    },
  );
}

test('the cap hook refuses an edit once the change is past the cap', () => {
  const ran = edit(3);
  expect(ran.exitCode).toBe(2);
  expect(String(ran.stderr)).toContain(
    'The change is at 5 lines, past the 3-line cap',
  );
});

test('the cap hook allows edits under the cap, leaving out lock files', () => {
  expect(edit(10).exitCode).toBe(0);
});
