import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { IgorError } from '../src/errors/index.ts';
import { checks } from './index.ts';

function fixture(check: string, kind: 'bad' | 'good') {
  return join(import.meta.dir, 'fixtures', check, kind);
}

function run(check: string, kind: 'bad' | 'good') {
  const found = checks.find((c) => c.name === check);

  if (!found) {
    throw new IgorError('checks', `no check named ${check}`);
  }

  return found.run(fixture(check, kind));
}

describe('no-comments', () => {
  test('finds a line comment and a block comment', async () => {
    const findings = await run('no-comments', 'bad');
    expect(findings.map((f) => f.line)).toEqual([1, 2]);
    expect(findings.every((f) => f.file === 'x.ts')).toBe(true);
  });

  test('ignores // inside strings, regexes and templates', async () => {
    expect(await run('no-comments', 'good')).toEqual([]);
  });
});

describe('deps-allowlist', () => {
  test('names unapproved packages in package.json and bun.lock', async () => {
    const findings = await run('deps-allowlist', 'bad');
    const messages = findings.map((f) => `${f.file} ${f.message}`);
    expect(messages).toHaveLength(2);
    expect(
      messages.some(
        (m) => m.startsWith('package.json') && m.includes('left-pad'),
      ),
    ).toBe(true);
    expect(
      messages.some((m) => m.startsWith('bun.lock') && m.includes('is-odd')),
    ).toBe(true);
  });

  test('passes the approved packages', async () => {
    expect(await run('deps-allowlist', 'good')).toEqual([]);
  });
});

describe('no-new-markdown', () => {
  test('finds markdown outside the allowed places', async () => {
    const findings = await run('no-new-markdown', 'bad');
    expect(findings.map((f) => f.file)).toEqual(['src/notes.md']);
  });

  test('allows the README and docs/superpowers', async () => {
    expect(await run('no-new-markdown', 'good')).toEqual([]);
  });
});

describe('import-boundaries', () => {
  test("finds an import past another feature's index", async () => {
    const findings = await run('import-boundaries', 'bad');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.file).toBe('src/a/x.ts');
    expect(findings[0]?.line).toBe(1);
  });

  test('allows another index and the same feature', async () => {
    expect(await run('import-boundaries', 'good')).toEqual([]);
  });
});

describe('line-length', () => {
  test('finds a line over 80 characters', async () => {
    const findings = await run('line-length', 'bad');
    expect(findings.map((f) => f.line)).toEqual([1]);
  });

  test('passes lines of 80 or fewer', async () => {
    expect(await run('line-length', 'good')).toEqual([]);
  });
});

describe('no-bare-json-parse', () => {
  test('finds JSON.parse and .json() outside src/json', async () => {
    const findings = await run('no-bare-json-parse', 'bad');
    expect(findings.map((f) => f.file)).toEqual(['src/a/x.ts', 'src/a/y.ts']);
  });

  test('allows JSON.parse in src/json only', async () => {
    expect(await run('no-bare-json-parse', 'good')).toEqual([]);
  });
});

describe('sql-named-params', () => {
  test('finds a ? placeholder in SQL', async () => {
    const findings = await run('sql-named-params', 'bad');
    expect(findings.map((f) => f.line)).toEqual([1]);
  });

  test('allows named params and ? in plain text', async () => {
    expect(await run('sql-named-params', 'good')).toEqual([]);
  });
});

describe('no-raw-error', () => {
  test('finds new Error outside src/errors', async () => {
    const findings = await run('no-raw-error', 'bad');
    expect(findings.map((f) => `${f.file}:${f.line}`)).toEqual([
      'src/a/x.ts:2',
    ]);
  });

  test('allows IgorError', async () => {
    expect(await run('no-raw-error', 'good')).toEqual([]);
  });
});
