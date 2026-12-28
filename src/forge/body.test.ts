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
  redGreen: {
    added: [
      'theme.test.ts',
    ],
    base: {
      exitCode: 1,
      log: '/logs/base',
      name: 'tests',
      ok: false,
    },
    head: {
      exitCode: 0,
      log: '/logs/head',
      name: 'tests',
      ok: true,
    },
    tests: [
      'theme.test.ts',
    ],
  },
  removed: 3,
  testFiles: [
    'theme.test.ts',
  ],
  tier: 'low',
};

test('the body opens with the scorecard, then the spec', () => {
  expect(
    prBody(1, {
      proof,
      spec,
    }),
  ).toBe(
    [
      '| | |',
      '|---|---|',
      '| Intent | A dark mode |',
      '| Size | 2 files, +12 −3, under the 400 cap |',
      '| Gates | tests ✅ · lint ❌ |',
      '| Proof | 1 new test: fails on base ❌ → passes on head ✅ |',
      '| CI | ⏳ running |',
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
      'Opened by Igor for item #1.',
      '',
    ].join('\n'),
  );
});

test('missing artifacts leave their rows out', () => {
  expect(prBody(4, {})).toBe(
    [
      '| | |',
      '|---|---|',
      '| CI | ⏳ running |',
      '',
      'Opened by Igor for item #4.',
      '',
    ].join('\n'),
  );
});

test('the CI row shows what CI said', () => {
  expect(prBody(4, {}, '✅ 2 checks pass on `a1b2c3d`')).toContain(
    '| CI | ✅ 2 checks pass on `a1b2c3d` |',
  );
});

test('a big change is over the cap', () => {
  const body = prBody(1, {
    proof: {
      ...proof,
      added: 398,
      files: 1,
    },
  });
  expect(body).toContain('| Size | 1 file, +398 −3, over the 400 cap |');
});

test('the proof row says what proof found', () => {
  const rows = [
    'no new tests',
    {
      ...proof.redGreen,
      added: [],
      base: null,
    },
    {
      ...proof.redGreen,
      head: {
        ...proof.redGreen.head,
        ok: false,
      },
    },
  ].map((redGreen) =>
    prBody(1, {
      proof: {
        ...proof,
        redGreen,
      },
    })
      .split('\n')
      .find((line) => line.startsWith('| Proof')),
  );
  expect(rows).toEqual([
    '| Proof | no new tests |',
    '| Proof | 1 changed test: passes on head ✅ |',
    '| Proof | 1 new test: fails on head ❌ |',
  ]);
});

test('the proof row names each other repo', () => {
  const body = prBody(1, {
    proof: {
      ...proof,
      parts: {
        api: 'no new tests',
      },
    },
  });
  expect(body).toContain(
    '| Proof | 1 new test: fails on base ❌ → passes on head ✅ · '
      + 'api: no new tests |',
  );
});

test('the review row gives the grade and where each note is', () => {
  const lenses = [
    {
      grade: 'A',
      lens: 'fit',
      notes: [
        {
          file: 'src/a.ts',
          line: 4,
          note: 'a nit',
        },
      ],
    },
  ];
  expect(
    prBody(1, {
      grade: {
        lenses,
        grade: 'A',
      },
    }),
  ).toContain('| Review | grade A · 1 note (src/a.ts:4) |');
  expect(
    prBody(1, {
      grade: {
        grade: 'A',
        lenses: [],
      },
    }),
  ).toContain('| Review | grade A · no notes |');
});

test('the coverage row counts the changed lines covered', () => {
  const rows = [
    {
      covered: 42,
      tracked: 45,
    },
    {
      covered: 0,
      tracked: 0,
    },
    'no coverage report set',
  ].map((coverage) =>
    prBody(1, {
      proof: {
        ...proof,
        coverage,
      },
    })
      .split('\n')
      .find((line) => line.startsWith('| Coverage')),
  );
  expect(rows).toEqual([
    '| Coverage | 42 of 45 changed lines (93%) |',
    '| Coverage | no changed lines in the report |',
    '| Coverage | no coverage report set |',
  ]);
});

test('the clones row names each copy the change adds', () => {
  const rows = [
    [
      {
        at: 'a.py:3',
        from: 'b.py:9',
      },
    ],
    [],
  ].map((clones) =>
    prBody(1, {
      proof: {
        ...proof,
        clones,
      },
    })
      .split('\n')
      .find((line) => line.startsWith('| Clones')),
  );
  expect(rows).toEqual([
    '| Clones | a.py:3 copies b.py:9 |',
    '| Clones | no copied code |',
  ]);
});
