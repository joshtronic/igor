import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionPath } from '../engine/index.ts';
import { planBrief } from '../session/index.ts';
import {
  fakePlanner,
  gatesPlan,
  git,
  scratchRepo,
  withOrigin,
} from '../testing/index.ts';
import { onboard } from './index.ts';

type Run = {
  asked: string[];
  calls: () => string[][];
  repo: string;
  result: Awaited<ReturnType<typeof onboard>>;
  said: string[];
};

async function run(plans: string[], answers: string[]): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), 'igor-onboard-'));
  const repo = withOrigin(scratchRepo());
  const asked: string[] = [];
  const said: string[] = [];
  const result = await onboard(
    {
      ask: (question) => {
        asked.push(question);
        return Promise.resolve(answers.shift());
      },
      out: (line) => said.push(line),
      piBin: fakePlanner(dir, plans),
      stateDir: join(dir, 'state'),
    },
    repo,
  );
  return {
    asked,
    repo,
    result,
    said,
    calls: () =>
      readFileSync(join(dir, 'calls'), 'utf8')
        .split('--\n')
        .filter(Boolean)
        .map((call) => call.trimEnd().split('\n')),
  };
}

test('a plan whose gates pass is written on yes', async () => {
  const done = await run(
    [
      gatesPlan('lint: true'),
    ],
    [
      'y',
    ],
  );
  expect(done.result).toEqual({
    lint: 'true',
  });
  expect(done.said).toContain('✅ lint');
  expect(done.asked).toEqual([
    'Save these gates? [Y/n] ',
  ]);
});

test('the session plans in the repo under its name, not remotely', async () => {
  const done = await run(
    [
      gatesPlan('lint: true'),
    ],
    [
      'y',
    ],
  );
  const [call = []] = done.calls();
  expect(call).toContain(extensionPath);
  const plans = /markdown files in (\S+\/plans\/onboard-[0-9a-f-]{36})\/,/;
  const [, dir = ''] = call.join('\n').match(plans) ?? [];
  expect(call.join('\n')).toContain(planBrief(dir));
  expect(call.find((arg) => arg.endsWith('· onboarding'))).toBeDefined();
  expect(call).toContain('--session-id');
  expect(call.join('\n')).toContain('# Onboard this repo');
});

test('no to writing keeps the gates out', async () => {
  const done = await run(
    [
      gatesPlan('lint: true'),
    ],
    [
      'n',
    ],
  );
  expect(done.result).toBeUndefined();
});

test('a failing gate can reopen the session with its output', async () => {
  const done = await run(
    [
      gatesPlan('tests: echo red; exit 1'),
      gatesPlan('tests: true'),
    ],
    [
      'y',
      'y',
    ],
  );
  expect(done.asked[0]).toBe('Reopen the session with the failures? [Y/n] ');
  const [first = [], second = []] = done.calls();
  const id = first[first.indexOf('--session-id') + 1];
  expect(second.slice(0, 2)).toEqual([
    '--session-id',
    id ?? 'missing',
  ]);
  expect(second.join('\n')).toContain('❌ tests\n\ntests:\nred');
  expect(done.result).toEqual({
    tests: 'true',
  });
});

test('a failing gate left closed returns nothing', async () => {
  const done = await run(
    [
      gatesPlan('tests: false'),
    ],
    [
      'n',
    ],
  );
  expect(done.result).toBeUndefined();
});

test('a session that leaves no plan says so and offers to reopen', async () => {
  const done = await run(
    [],
    [
      'n',
    ],
  );
  expect(done.said).toContain("the session's plan had no gates block");
  expect(done.result).toBeUndefined();
});

test('a gates block Igor cannot read names the problem', async () => {
  const done = await run(
    [
      gatesPlan('deploy: make deploy'),
    ],
    [
      'n',
    ],
  );
  expect(done.said).toContain('[project] the plan: unknown gate role deploy');
});

test('onboarding leaves no trace in the repo', async () => {
  const done = await run(
    [
      gatesPlan('lint: true'),
    ],
    [
      'y',
    ],
  );
  const exclude = join(done.repo, '.git', 'info', 'exclude');
  const listed = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
  expect(listed).not.toContain('plans');
  expect(git(done.repo, 'status', '--porcelain')).toBe('');
});
