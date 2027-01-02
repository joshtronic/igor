import { expect, test } from 'bun:test';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

const shipped = [
  'design',
  'plan',
  'review',
  'tdd',
];

test('the release has the reviewed skill set', () => {
  expect(lstatSync(join(root, 'skills')).isDirectory()).toBe(true);
  expect(readdirSync(join(root, 'skills')).sort()).toEqual(shipped);
});

for (const name of shipped) {
  test(`the ${name} skill declares its name and purpose`, () => {
    const path = join(root, 'skills', name, 'SKILL.md');
    expect(lstatSync(join(root, 'skills', name)).isDirectory()).toBe(true);
    const stat = lstatSync(path);
    expect(stat.isFile()).toBe(true);
    expect(stat.nlink).toBe(1);
    expect(stat.mode & 0o111).toBe(0);
    expect(stat.size).toBeLessThanOrEqual(1_048_576);
    const text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(readFileSync(path));
    expect(text.replaceAll(/[\n\t]/g, '')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(text.startsWith(`---\nname: ${name}\ndescription: `)).toBe(true);
    expect(text).toMatch(/\ndescription: [^\n]+\n---\n\n# \S/);
  });
}
