import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectConfig } from '../project/index.ts';
import { runGates } from './index.ts';

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) {
    rmSync(dir, {
      force: true,
      recursive: true,
    });
  }
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'igor-gates-'));
  dirs.push(dir);
  return dir;
}

function config(over: Partial<ProjectConfig>): ProjectConfig {
  return {
    allowHosts: [],
    checks: [],
    defaultBranch: 'main',
    forge: 'github',
    gates: [],
    merge: 'chore: merge {base}',
    waitingCap: 10,
    workflow: 'change',
    ...over,
  };
}

test('passing and failing gates report ok and their exit codes', () => {
  const cfg = config({
    checks: [
      {
        cmd: [
          'sh',
          '-c',
          'echo nope; exit 3',
        ],
        name: 'lint',
      },
    ],
    gates: [
      {
        cmd: [
          'sh',
          '-c',
          'echo hello',
        ],
        name: 'tests',
      },
    ],
  });
  const results = runGates(cfg, temp(), temp());
  expect(results.map(({ log, ...r }) => r)).toEqual([
    {
      exitCode: 0,
      name: 'tests',
      ok: true,
      timedOut: false,
    },
    {
      exitCode: 3,
      name: 'lint',
      ok: false,
      timedOut: false,
    },
  ]);
  expect(readFileSync(results[0]?.log ?? '', 'utf8')).toBe('hello\n');
  expect(readFileSync(results[1]?.log ?? '', 'utf8')).toBe('nope\n');
});

test('gates run in the worktree', () => {
  const worktree = temp();
  const cfg = config({
    gates: [
      {
        cmd: [
          'pwd',
        ],
        name: 'where',
      },
    ],
  });
  const [result] = runGates(cfg, worktree, temp());
  expect(readFileSync(result?.log ?? '', 'utf8').trim()).toEndWith(
    worktree.split('/').at(-1) ?? '',
  );
});

test('a missing executable fails with a log that says so', () => {
  const cfg = config({
    gates: [
      {
        cmd: [
          'no-such-cmd-xyz',
        ],
        name: 'x',
      },
    ],
  });
  const [result] = runGates(cfg, temp(), temp());
  expect(result).toMatchObject({
    exitCode: null,
    ok: false,
    timedOut: false,
  });
  expect(readFileSync(result?.log ?? '', 'utf8')).toContain(
    'not found: no-such-cmd-xyz',
  );
});

test('a gate past its timeout is stopped and marked', () => {
  const cfg = config({
    gates: [
      {
        cmd: [
          'sleep',
          '5',
        ],
        name: 'slow',
      },
    ],
  });
  const started = Date.now();
  const [result] = runGates(cfg, temp(), temp(), 200);
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(result).toMatchObject({
    exitCode: null,
    ok: false,
    timedOut: true,
  });
});

test('two gates with the same name get separate logs', () => {
  function echo(text: string): string[] {
    return [
      'sh',
      '-c',
      `echo ${text}`,
    ];
  }
  const cfg = config({
    gates: [
      {
        cmd: echo('one'),
        name: 'same',
      },
      {
        cmd: echo('two'),
        name: 'same',
      },
    ],
  });
  const [a, b] = runGates(cfg, temp(), temp());
  expect(a?.log).not.toBe(b?.log);
});

test('a timed-out gate says so at the end of its log', () => {
  const cfg = config({
    gates: [
      {
        cmd: [
          'sh',
          '-c',
          'echo started; sleep 5',
        ],
        name: 'slow',
      },
    ],
  });
  const [result] = runGates(cfg, temp(), temp(), 200);
  expect(readFileSync(result?.log ?? '', 'utf8')).toBe(
    'started\n\ntimed out after 0.2s\n',
  );
});
