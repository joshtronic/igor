import { expect, test } from 'bun:test';
import { git, scratchRepo } from '../src/testing/index.ts';
import { evidence } from './evidence.ts';
import { firstUses } from './evidence-firsts.ts';
import { gate, section, stage } from './testing/evidence.ts';

async function change(
  before: Record<string, string>,
  after: Record<string, string>,
): Promise<{
  base: string;
  dir: string;
}> {
  const dir = scratchRepo();
  await stage(dir, before);
  git(dir, 'commit', '-q', '-m', 'feat: before');
  const base = git(dir, 'rev-parse', 'HEAD');
  await stage(dir, after);
  git(dir, 'commit', '-q', '-m', 'feat: after');
  return {
    base,
    dir,
  };
}

async function firsts(
  before: Record<string, string>,
  after: Record<string, string>,
): Promise<string> {
  const { base, dir } = await change(before, after);
  return firstUses(dir, base);
}

test('a new operator is listed by name, where it first appears', async () => {
  const out = await firsts(
    {
      'a.ts': 'let a = false;\na = a || true;\n',
    },
    {
      'b.ts': 'let b = false;\n\nb ||= true;\n',
    },
  );
  expect(out).toBe(
    '🆕 First use in this codebase:\n\n'
      + '- `||=` (logical OR assignment) at `b.ts:3`',
  );
});

test('syntax the base already used is not listed', async () => {
  expect(
    await firsts(
      {
        'a.ts': 'let a = 0;\na ||= 1;\n',
      },
      {
        'b.ts': 'let b = 0;\nb ||= 2;\n',
      },
    ),
  ).toBe('🆕 First use in this codebase: none');
});

test('a first use in a test counts, one in a fixture does not', async () => {
  expect(
    await firsts(
      {
        'a.ts': 'let a = 0;\na += 1;\n',
      },
      {
        'a.test.ts': 'let t = 0;\nt ??= 1;\n',
        'fixtures/x.ts': 'let f = 0;\nf ||= 1;\n',
      },
    ),
  ).toBe(
    '🆕 First use in this codebase:\n\n'
      + '- `??=` (nullish assignment) at `a.test.ts:2`',
  );
});

test('a new import from a package or node module is listed', async () => {
  const out = await firsts(
    {
      'a.ts': "import { join } from 'node:path';\nexport const a = join;\n",
    },
    {
      'b.ts':
        "import { dirname, join } from 'node:path';\n"
        + "import { c } from './c.ts';\n"
        + 'export const b = [dirname, join, c];\n',
    },
  );
  expect(out).toContain('- `dirname` from `node:path` at `b.ts:1`');
  expect(out).toContain('- array literal expression at `b.ts:3`');
  expect(out).not.toContain('`join`');
  expect(out).not.toContain('./c.ts');
});

test('new built-ins, Bun APIs and using declarations are listed', async () => {
  const out = await firsts(
    {
      'a.ts': 'export const a = new Map();\n',
    },
    {
      'b.ts':
        'export function b(): void {\n'
        + '  using s = new DisposableStack();\n'
        + "  s.defer(() => Bun.spawnSync(['true']));\n"
        + '}\n',
    },
  );
  expect(out).toContain('- `using` (a declaration disposed at scope end)');
  expect(out).toContain('- `DisposableStack` (a built-in) at `b.ts:2`');
  expect(out).toContain('- `Bun.spawnSync` at `b.ts:3`');
  expect(out).not.toContain('`Map`');
});

test('a name the file declares itself is not a built-in', async () => {
  expect(
    await firsts(
      {
        'a.ts': 'export const a = 1;\n',
      },
      {
        'b.ts': 'const Response = 1;\nexport const b = Response;\n',
      },
    ),
  ).not.toContain('`Response`');
});

test('evidence shows first uses under its changes', async () => {
  const { base, dir } = await change(
    {
      'a.ts': 'export const a = 1;\n',
    },
    {
      'b.ts': 'let b = 0;\nb ??= 1;\n',
    },
  );
  expect(section(await evidence(dir, base, gate), 'Changes')).toContain(
    '- `??=` (nullish assignment) at `b.ts:2`',
  );
});

test('a new default import is listed by its module', async () => {
  expect(
    await firsts(
      {
        'a.ts': "import { join } from 'node:path';\nexport const a = join;\n",
      },
      {
        'b.ts': "import ts from 'typescript';\nexport const b = ts;\n",
      },
    ),
  ).toContain('- `typescript` at `b.ts:1`');
});
