import { expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scratchRepo } from '../src/testing/index.ts';
import { fileTypes } from './file-types.ts';
import { stage } from './testing/evidence.ts';

test('file-types skips what git ignores, not what it tracks', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    '.gitignore': '/tmp/\n',
    'kept.tmp': 'x\n',
  });
  await Bun.write(join(dir, 'tmp', 'run.tmp'), 'x\n');
  const found = await fileTypes.run(dir);
  expect(found.map((f) => `${f.file} ${f.message}`)).toEqual([
    'kept.tmp .tmp files are not allowed; the types are in file-types.ts',
  ]);
});

test('file-types refuses to run outside a git repository', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'igor-bare-')));
  await expect(fileTypes.run(dir)).rejects.toThrow('not a git repository');
  rmSync(dir, {
    force: true,
    recursive: true,
  });
});

test('file-types allows the install script and no other shell', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    'install.sh': 'echo hi\n',
    'src/run.sh': 'echo hi\n',
  });
  const found = await fileTypes.run(dir);
  expect(found.map((f) => `${f.file} ${f.message}`)).toEqual([
    'src/run.sh .sh files are not allowed; the types are in file-types.ts',
  ]);
});

test('workflow docs and reviewed skills have explicit paths', async () => {
  const dir = scratchRepo();
  await stage(dir, {
    'docs/workflow.md': 'workflow',
    'skills/plan/run.ts': 'unexpected',
    'skills/plan/SKILL.md': 'plan',
    'skills/unknown/SKILL.md': 'unexpected',
    'TODO.md': 'tasks',
  });
  const found = await fileTypes.run(dir);
  expect(found.map((item) => item.file).sort()).toEqual([
    'skills/plan/run.ts',
    'skills/unknown/SKILL.md',
  ]);
});
