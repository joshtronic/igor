import { expect, test } from 'bun:test';
import { formatProblem, schemaFor } from './schemas.ts';

const spec = {
  doneWhen: [
    'the toggle works',
  ],
  goal: 'A dark mode',
  tests: [
    {
      catches: 'the toggle does nothing',
      name: 'toggle flips the theme',
    },
  ],
  tier: 'low',
};

const build = {
  pushbacks: [
    {
      id: 3,
      name: 'checks/no-todo.ts',
      reason: 'a TODO slipped through',
      resolution: 'check',
    },
  ],
  summary: 'Added the toggle.',
};

test('a good spec and a good build pass', () => {
  expect(formatProblem('spec', spec)).toBeUndefined();
  expect(formatProblem('build', build)).toBeUndefined();
});

test('a missing field is named', () => {
  expect(
    formatProblem('spec', {
      ...spec,
      goal: undefined,
    }),
  ).toBe('spec.goal is missing');
});

test('Igor chooses commit messages and refuses model supplied ones', () => {
  expect(formatProblem('build', build)).toBeUndefined();
  expect(
    formatProblem('build', {
      ...build,
      commit: 'feat: add a dark mode toggle',
    }),
  ).toBe('build.commit is not allowed; Igor chooses commit messages');
});

test('a wrong type is named with its path', () => {
  expect(
    formatProblem('spec', {
      ...spec,
      tests: [
        {
          catches: 'x',
          name: 7,
        },
      ],
    }),
  ).toBe('spec.tests[0].name should be a string');
});

test('a value outside its enum is named', () => {
  expect(
    formatProblem('spec', {
      ...spec,
      tier: 'huge',
    }),
  ).toBe('spec.tier should be one of low, medium, high');
  expect(
    formatProblem('build', {
      ...build,
      pushbacks: [
        {
          ...build.pushbacks[0],
          resolution: 'ignore',
        },
      ],
    }),
  ).toBe(
    'build.pushbacks[0].resolution should be one of impossible, check, watch',
  );
});

test('plain text instead of an object is refused', () => {
  expect(formatProblem('spec', 'Banana.')).toBe('spec should be an object');
});

test('an optional field may be left out but must be right if present', () => {
  expect(
    formatProblem('spec', {
      ...spec,
      notes: 3,
    }),
  ).toBe('spec.notes should be a string');
});

test('an artifact with no schema has no problem', () => {
  expect(formatProblem('gates', [])).toBeUndefined();
  expect(schemaFor('gates')).toBeUndefined();
  expect(schemaFor('spec')).toMatchObject({
    type: 'object',
  });
});

test('a grade is A to F, and each note has a file, line and note', () => {
  expect(
    formatProblem('grade', {
      grade: 'A',
      notes: [
        {
          file: 'a.ts',
          line: 4,
          note: 'off by one',
        },
      ],
    }),
  ).toBeUndefined();
  expect(
    formatProblem('grade', {
      grade: 'E',
      notes: [],
    }),
  ).toBe('grade.grade should be one of A, B, C, D, F');
  expect(
    formatProblem('grade', {
      grade: 'B',
      notes: [
        {
          file: 'a.ts',
          note: 'no line',
        },
      ],
    }),
  ).toBe('grade.notes[0].line is missing');
});
