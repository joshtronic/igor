import { expect, test } from 'bun:test';
import { git, scratchRepo } from '../src/testing/index.ts';
import { briefChanges } from './evidence-briefs.ts';
import { stage } from './testing/evidence.ts';

async function briefsRepo(): Promise<{
  base: string;
  dir: string;
}> {
  const dir = scratchRepo();
  await stage(dir, {
    'src/briefs/build.txt': 'Build it.\n',
    'src/briefs/old.txt': 'Gone soon.\n',
    'src/briefs/shape.txt': 'Shape it.\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: briefs');
  const base = git(dir, 'rev-parse', 'HEAD');
  return {
    base,
    dir,
  };
}

test('brief changes list briefs added, edited, moved, removed', async () => {
  const { base, dir } = await briefsRepo();
  git(dir, 'mv', 'src/briefs/build.txt', 'src/briefs/build.md');
  git(dir, 'rm', '-q', 'src/briefs/old.txt');
  await stage(dir, {
    'src/briefs/review.md': 'Review it.\n',
    'src/briefs/shape.txt': 'Shape it well.\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: new briefs');
  const out = briefChanges(dir, base);
  expect(out).toStartWith(
    '📝 Briefs changed:\n\n'
      + '- 🔁 `src/briefs/build.txt` → `src/briefs/build.md`\n'
      + '- ➖ `src/briefs/old.txt`\n'
      + '- ➕ `src/briefs/review.md`\n'
      + '- ✏️ `src/briefs/shape.txt`\n',
  );
  expect(out).toContain('-Shape it.\n+Shape it well.');
});

test('brief changes say none when the branch leaves briefs alone', async () => {
  const { base, dir } = await briefsRepo();
  await stage(dir, {
    'src/other.ts': 'export const x = 1;\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: other');
  expect(briefChanges(dir, base)).toBe('📝 Briefs changed: none');
});
