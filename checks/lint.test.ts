import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scratchRepo } from '../src/testing/index.ts';

function check(expression: string, rule?: string): void {
  const cwd = scratchRepo();
  for (const name of [
    'biome.json',
    'biome.typescript.json',
  ]) {
    copyFileSync(name, join(cwd, name));
  }
  mkdirSync(join(cwd, 'src'));
  const file = join(cwd, 'src', 'probe.ts');
  writeFileSync(file, `let count = 0; ${expression}; console.log(count);`, {
    flag: 'wx',
  });
  const result = spawnSync(
    resolve('node_modules/.bin/biome'),
    [
      'lint',
      file,
    ],
    {
      cwd,
      encoding: 'utf8',
    },
  );
  expect(result.status).toBe(rule ? 1 : 0);
  if (rule) {
    expect(result.stderr).toContain(rule);
  }
}

test('lint rejects increment and decrement operators', () => {
  check('count++', 'noIncrementDecrement');
  check('--count', 'noIncrementDecrement');
  check('count += 1');
});

test('decimal separators start at four digits', () => {
  check('count += 999');
  check('count += 1000', 'useNumericSeparators');
  check('count += 1_000');
  check('count += 30000', 'useNumericSeparators');
  check('count += 30_000');
});

test('infinite loops use while and counted loops keep for', () => {
  check('for (;;) { count += 1; break; }', 'useWhile');
  check('while (true) { count += 1; break; }');
  check('for (; count < 3; count += 1) { console.log(count); }');
});
