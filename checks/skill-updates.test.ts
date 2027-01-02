import { expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratchDir } from './scratch.ts';
import { skillDiff } from './skill-diff.ts';
import { upstreamDiff } from './skill-sources.ts';

function skill(dir: string, text = 'Discuss the change.\n'): string {
  mkdirSync(dir, {
    recursive: true,
  });
  writeFileSync(join(dir, 'SKILL.md'), text);
  return dir;
}

test('skill comparison checks inputs without installing them', () => {
  using cleanup = new DisposableStack();
  const root = scratchDir(cleanup);
  const candidate = skill(join(root, 'outside'));
  const diff = skillDiff(root, 'design', candidate);
  expect(diff).toContain('+Discuss the change.');
  expect(existsSync(join(root, 'skills'))).toBe(false);
  const compare = skillDiff.bind(null, root, 'design', candidate);
  expect(() => skillDiff(root, '../x', candidate)).toThrow();
  expect(() => skillDiff(root, 'design', root)).toThrow();
  expect(() =>
    skillDiff(root, 'design', join(candidate, 'SKILL.md')),
  ).toThrow();
  skill(join(root, 'skills', 'design'));
  skill(join(candidate, 'docs'));
  expect(compare()).toContain('docs/SKILL.md');
  const file = join(candidate, 'docs', 'SKILL.md');
  chmodSync(file, 0o755);
  expect(compare).toThrow('executable');
  writeFileSync(join(candidate, 'bad!'), '');
  expect(compare).toThrow('unsafe');
});

const before = '1'.repeat(40);

const head = '2'.repeat(40);

const source = {
  branch: 'main',
  files: [
    'skills/plan/SKILL.md',
  ],
  repo: 'example/project',
  revision: before,
};

function serve(url: string): Promise<Response> {
  if (url.startsWith('https://api.github.com/')) {
    return Promise.resolve(new Response(head));
  }
  const old = url.includes(before);
  return Promise.resolve(new Response(old ? 'One\n' : 'Two\n'));
}

test('upstream comparisons leave the baseline untouched', async () => {
  const diff = await upstreamDiff(source, serve);
  expect(diff).toContain('-One');
  expect(diff).toContain('+Two');
  expect(source.revision).toBe(before);
  await upstreamDiff(source, async () => new Response(before));
  await expect(
    upstreamDiff(source, async () => new Response()),
  ).rejects.toThrow();
});

test('unsafe upstream content is refused', async () => {
  for (const text of [
    '\u001b[2J',
    '\u202e',
    'z'.repeat(1_048_577),
  ]) {
    await expect(
      upstreamDiff(source, (url) =>
        url.includes(head) ? Promise.resolve(new Response(text)) : serve(url),
      ),
    ).rejects.toThrow();
  }
});
