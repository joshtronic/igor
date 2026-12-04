import { expect, test } from 'bun:test';
import { evidence } from './evidence.ts';
import { callers } from './evidence-callers.ts';
import { change, gate, section } from './testing/evidence.ts';

function lib(body: string): string {
  return `export function double(n: number): number {\n  return ${body};\n}\n`;
}

const use =
  "import { double } from './lib.ts';\n\n" + 'export const four = double(2);\n';

async function callersOf(
  before: Record<string, string>,
  after: Record<string, string>,
): Promise<string> {
  const { base, dir } = await change(before, after);
  return callers(dir, base);
}

test('a changed export lists its callers outside the diff', async () => {
  expect(
    await callersOf(
      {
        'lib.ts': lib('n * 2'),
        'use.ts': use,
      },
      {
        'lib.ts': lib('n + n'),
      },
    ),
  ).toBe(
    '📞 Callers of changed exports:\n\n' + '- `double` in `lib.ts`: `use.ts:3`',
  );
});

test('a caller the PR also changed is not listed', async () => {
  expect(
    await callersOf(
      {
        'lib.ts': lib('n * 2'),
        'use.ts': use,
      },
      {
        'lib.ts': lib('n + n'),
        'use.ts': use.replace('double(2)', 'double(3)'),
      },
    ),
  ).toBe(
    '📞 Callers of changed exports:\n\n'
      + '- `double` in `lib.ts`: none outside the diff',
  );
});

test('callers through a re-export are found', async () => {
  expect(
    await callersOf(
      {
        'index.ts': "export { double } from './lib.ts';\n",
        'lib.ts': lib('n * 2'),
        'use.ts': use.replace('./lib.ts', './index.ts'),
      },
      {
        'lib.ts': lib('n + n'),
      },
    ),
  ).toContain('`use.ts:3`');
});

test('new and unchanged exports are not listed', async () => {
  expect(
    await callersOf(
      {
        'lib.ts': lib('n * 2'),
      },
      {
        'more.ts': 'export function more(): number {\n  return 1;\n}\n',
      },
    ),
  ).toBe('📞 Callers of changed exports: none');
});

test('evidence shows callers under its changes', async () => {
  const { base, dir } = await change(
    {
      'lib.ts': lib('n * 2'),
      'use.ts': use,
    },
    {
      'lib.ts': lib('n + n'),
    },
  );
  expect(section(await evidence(dir, base, gate), 'Changes')).toContain(
    '- `double` in `lib.ts`: `use.ts:3`',
  );
});
