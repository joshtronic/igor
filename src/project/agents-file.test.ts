import { expect, test } from 'bun:test';
import { gatesFrom } from './agents.ts';

test('gatesFrom runs each gate through the shell, fast apart', () => {
  expect(
    gatesFrom({
      fast: 'lint-files {files}',
      lint: 'make lint && make check',
      run: 'bun dev',
      tests: 'bun test',
    }),
  ).toEqual({
    fast: 'lint-files {files}',
    gates: [
      {
        cmd: [
          'sh',
          '-c',
          'make lint && make check',
        ],
        name: 'lint',
      },
      {
        cmd: [
          'sh',
          '-c',
          'bun test',
        ],
        name: 'tests',
      },
    ],
    run: 'bun dev',
  });
});
