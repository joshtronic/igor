import { expect, test } from 'bun:test';
import { fakeEngine } from './fake.ts';
import type { RunRequest } from './index.ts';

const req: RunRequest = {
  allowHosts: [],
  brief: '',
  context: '',
  cwd: '/tmp',
  logPath: '/tmp/run.log',
  maxTurns: 1,
  schema: {},
  step: 'brainstorm',
  timeoutMs: 1_000,
};

test('a fake engine answers each step from its script', async () => {
  const engine = fakeEngine({
    brainstorm: (request) => ({
      artifact: {
        step: request.step,
      },
      log: request.logPath,
      result: 'success',
    }),
  });
  expect(await engine.run(req)).toEqual({
    artifact: {
      step: 'brainstorm',
    },
    log: '/tmp/run.log',
    result: 'success',
  });
});

test('a step with no script is a crash that says so', async () => {
  expect(
    await fakeEngine({}).run({
      ...req,
      step: 'build',
    }),
  ).toEqual({
    log: '/tmp/run.log',
    reason: 'the fake engine has no script for build',
    result: 'crash',
  });
});
