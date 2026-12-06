import { expect, test } from 'bun:test';
import { prBody } from './index.ts';

const spec = {
  doneWhen: [
    'the toggle works',
  ],
  goal: 'A dark mode',
  notes: 'Keep the light theme the default.',
  tests: [
    {
      catches: 'the toggle does nothing',
      name: 'toggle flips the theme',
    },
  ],
  tier: 'low',
};

const proof = {
  added: 12,
  files: 2,
  gates: [
    {
      name: 'tests',
      ok: true,
    },
    {
      name: 'lint',
      ok: false,
    },
  ],
  gatesPassed: false,
  removed: 3,
  testFiles: [
    'theme.test.ts',
  ],
  tier: 'low',
};

test('the body carries the spec, the gates and the proof', () => {
  expect(
    prBody(1, {
      proof,
      spec,
    }),
  ).toBe(
    [
      'A dark mode',
      '',
      'Keep the light theme the default.',
      '',
      '## Done when',
      '',
      '- the toggle works',
      '',
      '## Tests',
      '',
      '- toggle flips the theme: catches the toggle does nothing',
      '',
      '## Gates',
      '',
      '- ✅ tests',
      '- ❌ lint',
      '',
      '## Proof',
      '',
      '2 files changed, +12 −3. Test files: theme.test.ts.',
      '',
      'Opened by Igor for item #1.',
      '',
    ].join('\n'),
  );
});

test('missing artifacts leave their sections out', () => {
  expect(prBody(4, {})).toBe('Opened by Igor for item #4.\n');
});

test('a change with no test files says so', () => {
  const body = prBody(1, {
    proof: {
      ...proof,
      files: 1,
      testFiles: [],
    },
  });
  expect(body).toContain('1 file changed, +12 −3. Test files: none.');
});
