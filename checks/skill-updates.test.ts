import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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

test('a new skill shows every file without installing it', () => {
  using cleanup = new DisposableStack();
  const root = scratchDir(cleanup);
  const candidate = skill(join(root, 'outside'));
  writeFileSync(join(candidate, 'notes.md'), 'Review the tests.\n');
  const diff = skillDiff(root, 'design', candidate);
  expect(diff).toContain('+Discuss the change.');
  expect(diff).toContain('+Review the tests.');
  expect(existsSync(join(root, 'skills'))).toBe(false);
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
  expect(diff).toContain(head);
  expect(diff).toContain('skills/plan/SKILL.md');
  expect(diff).toContain('-One');
  expect(diff).toContain('+Two');
  expect(source.revision).toBe(before);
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
