import { expect, test } from 'bun:test';
import { evidence } from './evidence.ts';
import { change, gate, section } from './testing/evidence.ts';

const head = "import { expect, test } from 'bun:test';\n";

function math(add: string, mul: string): string {
  const signature = '(a: number, b: number): number';
  return (
    `export function add${signature} {\n  return ${add};\n}\n`
    + `export function mul${signature} {\n  return ${mul};\n}\n`
  );
}

const mulTest =
  "import { mul } from './math.ts';\n"
  + "test('mul works', () => expect(mul(2, 3)).toBe(6));\n";

const addTest =
  "import { add } from './math.ts';\n"
  + "test('add sums', () => expect(add(1, 2)).toBe(3));\n";

async function fixAdd(mul = 'a * b'): Promise<string> {
  const { base, dir } = await change(
    {
      'math.test.ts': `${head}${mulTest}`,
      'math.ts': math('a - b', 'a * b'),
    },
    {
      'math.test.ts': `${head}${mulTest}${addTest}`,
      'math.ts': math('a + b', mul),
    },
  );
  return evidence(dir, base, gate);
}

test('testing opens with the tests added, changed and removed', async () => {
  const { base, dir } = await change(
    {
      'a.test.ts':
        `${head}test('gone', () => {});\n`
        + "test('kept', () => expect(1).toBe(1));\n",
    },
    {
      'a.test.ts':
        `${head}test('kept', () => expect(2).toBe(2));\n`
        + "test('new', () => {});\n",
    },
  );
  expect(section(await evidence(dir, base, gate), 'Testing')).toContain(
    '🧮 Tests: 1 added, 1 changed, 1 removed',
  );
});

test('red lists only new and changed tests, counting the rest', async () => {
  const red = section(await fixAdd(), '🔴 Red');
  expect(red).toContain('- ❌ add sums');
  expect(red).not.toContain('mul works');
  expect(red).toContain('1 existing test passed, not listed');
});

test('green lists only new and changed tests, counting the rest', async () => {
  const green = section(await fixAdd(), '🟢 Green');
  expect(green).toContain('- ✅ add sums');
  expect(green).not.toContain('mul works');
  expect(green).toContain('1 existing test passed, not listed');
});

test('an existing test that fails is always listed', async () => {
  const green = section(await fixAdd('a / b'), '🟢 Green');
  expect(green).toContain('- ❌ mul works');
  expect(green).not.toContain('existing test passed');
});
