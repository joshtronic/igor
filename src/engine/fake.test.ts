import { expect, test } from 'bun:test';
import { fakeEngine } from './fake.ts';
import type { RunRequest } from './index.ts';

const req: RunRequest = {
  allowHosts: [],
  context: '',
  cwd: '/tmp',
  logPath: '/tmp/run.log',
  maxTurns: 1,
  prompt: '',
  role: 'pm',
  schema: {},
  timeoutMs: 1000,
};

test('a fake engine answers each role from its script', async () => {
  const engine = fakeEngine({
    pm: (r) => ({
      artifact: {
        role: r.role,
      },
      log: r.logPath,
      result: 'success',
    }),
  });
  expect(await engine.run(req)).toEqual({
    artifact: {
      role: 'pm',
    },
    log: '/tmp/run.log',
    result: 'success',
  });
});

test('a role with no script is a crash that says so', async () => {
  expect(
    await fakeEngine({}).run({
      ...req,
      role: 'builder',
    }),
  ).toEqual({
    log: '/tmp/run.log',
    reason: 'the fake engine has no script for builder',
    result: 'crash',
  });
});
