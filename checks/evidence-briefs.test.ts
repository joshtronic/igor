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
    'src/briefs/build.md': 'Build it.\n',
    'src/briefs/old.md': 'Gone soon.\n',
    'src/briefs/shape.md': 'Shape it.\n',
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
  git(dir, 'mv', 'src/briefs/build.md', 'src/briefs/make.md');
  git(dir, 'rm', '-q', 'src/briefs/old.md');
  await stage(dir, {
    'src/briefs/review.md': 'Review it.\n',
    'src/briefs/shape.md': 'Shape it well.\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: new briefs');
  const out = briefChanges(dir, base);
  expect(out).toStartWith(
    '📝 Briefs changed:\n\n'
      + '- 🔁 `src/briefs/build.md` → `src/briefs/make.md`\n'
      + '- ➖ `src/briefs/old.md`\n'
      + '- ➕ `src/briefs/review.md`\n'
      + '- ✏️ `src/briefs/shape.md`\n',
  );
  expect(out).toContain('-Shape it.\n+Shape it well.');
});

test('brief changes ignore code beside the briefs', async () => {
  const { base, dir } = await briefsRepo();
  await stage(dir, {
    'src/briefs/index.ts': 'export const x = 1;\n',
    'src/other.ts': 'export const x = 1;\n',
  });
  git(dir, 'commit', '-q', '-m', 'feat: other');
  expect(briefChanges(dir, base)).toBe('📝 Briefs changed: none');
});
