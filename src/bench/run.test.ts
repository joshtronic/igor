import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunRequest } from '../engine/index.ts';
import { fakeEngine } from '../engine/index.ts';
import { IgorError } from '../errors/index.ts';
import { git, scratchRepo } from '../testing/index.ts';
import type { BenchDeps, Task } from './index.ts';
import { benchTable, mineTasks, runTask } from './index.ts';

function answerTask(): {
  repo: string;
  task: Task;
} {
  const repo = scratchRepo();
  git(repo, 'checkout', '-q', '-b', 'topic');
  writeFileSync(join(repo, 'answer.txt'), '42\n');
  writeFileSync(join(repo, 'answer.test.sh'), 'grep -qx 42 answer.txt\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'work');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'feat: answer (#4)', 'topic');
  const [task] = mineTasks(repo);
  if (!task) {
    throw new IgorError('bench', 'no task mined');
  }
  return {
    repo,
    task,
  };
}

function writes(answer: string): ReturnType<typeof fakeEngine> {
  return fakeEngine({
    build: (req: RunRequest) => {
      writeFileSync(join(req.cwd, 'answer.txt'), answer);
      return {
        artifact: {
          commit: 'feat: answer',
          pushbacks: [],
          summary: 'Answered.',
        },
        log: req.logPath,
        result: 'success',
        usage: {
          cost: 0,
          inputTokens: 900,
          outputTokens: 100,
          toolErrors: 0,
          turns: 3,
        },
      };
    },
  });
}

async function scored(
  answer: string,
  more: Partial<BenchDeps> = {},
): ReturnType<typeof runTask> {
  const { repo, task } = answerTask();
  return await runTask(
    {
      repo,
      allowHosts: [],
      brief: 'You build.',
      engine: writes(answer),
      gates: [
        {
          cmd: [
            'sh',
            'answer.test.sh',
          ],
          name: 'tests',
        },
      ],
      label: 'fake',
      logDir: mkdtempSync(join(tmpdir(), 'igor-bench-logs-')),
      now: () => new Date('2026-12-27T12:00:00.000Z'),
      ...more,
    },
    task,
  );
}

test('a build that passes the PR’s own tests scores a pass', async () => {
  const score = await scored('42\n');
  expect(score).toMatchObject({
    label: 'fake',
    number: 4,
    passed: true,
    result: 'success',
    tokens: 1_000,
  });
});

test('a build that fails the PR’s own tests scores a fail', async () => {
  expect((await scored('41\n')).passed).toBe(false);
});

test('grading runs under the bench grade limit', async () => {
  const score = await scored('42\n', {
    gates: [
      {
        cmd: [
          'sh',
          '-c',
          'sleep 2; sh answer.test.sh',
        ],
        name: 'tests',
      },
    ],
    gradeTimeoutMs: 300,
  });
  expect(score.passed).toBe(false);
});

test('the run makes its log folder and leaves no worktree', async () => {
  const { repo, task } = answerTask();
  await runTask(
    {
      repo,
      allowHosts: [],
      brief: 'You build.',
      engine: writes('42\n'),
      gates: [],
      label: 'fake',
      logDir: join(mkdtempSync(join(tmpdir(), 'igor-bench-')), 'logs'),
    },
    task,
  );
  expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  expect(existsSync(join(repo, 'answer.txt'))).toBe(true);
});

test('the table gives each engine its pass count, tokens and time', () => {
  const at = '2026-12-27T12:00:00.000Z';
  expect(
    benchTable([
      {
        at,
        label: 'pi',
        number: 1,
        passed: true,
        result: 'success',
        seconds: 60,
        tokens: 2_000,
      },
      {
        at,
        label: 'pi',
        number: 2,
        passed: false,
        result: 'timeout',
        seconds: 180,
        tokens: 4_000,
      },
      {
        at,
        label: 'pi github-copilot/gpt-5',
        number: 1,
        passed: true,
        result: 'success',
        seconds: 30,
        tokens: 1_000,
      },
    ]),
  ).toEqual([
    '| Engine | Passed | Tokens per task | Minutes per task |',
    '| --- | --- | --- | --- |',
    '| pi | 1 of 2 | 3,000 | 2 |',
    '| pi github-copilot/gpt-5 | 1 of 1 | 1,000 | 0.5 |',
  ]);
});

test('install alone cannot earn a pass', async () => {
  const score = await scored('41\n', {
    gates: [
      {
        cmd: [
          'true',
        ],
        name: 'install',
      },
    ],
  });
  expect(score.passed).toBe(false);
});

test('an engine exception leaves no benchmark worktree', async () => {
  const { repo, task } = answerTask();
  const deps = {
    repo,
    allowHosts: [],
    brief: 'Build.',
    engine: fakeEngine({
      build: () => {
        throw new IgorError('bench', 'engine stopped');
      },
    }),
    gates: [],
    label: 'fake',
    logDir: mkdtempSync(join(tmpdir(), 'igor-logs-')),
  };
  await expect(runTask(deps, task)).rejects.toThrow('engine stopped');
  expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
});
