import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

const shipped = [
  'design',
  'plan',
  'review',
  'tdd',
];

test('the release has the reviewed skill set', () => {
  expect(readdirSync(join(root, 'skills')).sort()).toEqual(shipped);
});

for (const name of shipped) {
  test(`the ${name} skill declares its name and purpose`, () => {
    const path = join(root, 'skills', name, 'SKILL.md');
    const text = readFileSync(path, 'utf8');
    expect(text.startsWith(`---\nname: ${name}\ndescription: `)).toBe(true);
    expect(text).toMatch(/\ndescription: [^\n]+\n---\n\n# \S/);
  });
}
