import { expect, test } from 'bun:test';
import { buildProof } from './index.ts';

const diff = {
  added: 40,
  files: 3,
  removed: 2,
  testFiles: [
    'a.test.ts',
  ],
};

function gate(
  name: string,
  ok: boolean,
): {
  exitCode: number;
  log: string;
  name: string;
  ok: boolean;
  timedOut: boolean;
} {
  return {
    name,
    ok,
    exitCode: ok ? 0 : 1,
    log: `/logs/${name}`,
    timedOut: false,
  };
}

test('low-tier proof copies the diff numbers and the gates', () => {
  expect(
    buildProof(
      'low',
      [
        gate('tests', true),
      ],
      diff,
    ),
  ).toEqual({
    added: 40,
    files: 3,
    gates: [
      {
        name: 'tests',
        ok: true,
      },
    ],
    gatesPassed: true,
    removed: 2,
    testFiles: [
      'a.test.ts',
    ],
    tier: 'low',
  });
});

test('any failed gate means the gates did not pass', () => {
  const gates = [
    gate('tests', true),
    gate('lint', false),
  ];
  expect(buildProof('low', gates, diff).gatesPassed).toBe(false);
});

test('no gates at all is not a pass', () => {
  expect(buildProof('low', [], diff).gatesPassed).toBe(false);
});
