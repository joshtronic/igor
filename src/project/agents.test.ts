import { expect, test } from 'bun:test';
import { agentsLimit, gatesSection, parseGates, withGates } from './agents.ts';

const fence = '```';

function doc(...lines: string[]): string {
  return [
    '# Repo',
    '',
    '## Gates',
    '',
    `${fence}gates`,
    ...lines,
    fence,
    '',
  ].join('\n');
}

function refusal(text: string): string {
  try {
    parseGates(text, 'AGENTS.md');
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'no refusal';
}

test('parseGates reads each role and its command', () => {
  const text = doc(
    'install: bun install --frozen-lockfile',
    'fast: biome check {files}',
    'lint: bun run lint && bun run checks',
  );
  expect(parseGates(text, 'AGENTS.md')).toEqual({
    fast: 'biome check {files}',
    install: 'bun install --frozen-lockfile',
    lint: 'bun run lint && bun run checks',
  });
});

test('an empty gates block parses to no gates', () => {
  expect(parseGates(doc(), 'AGENTS.md')).toEqual({});
});

test('parseGates refuses a file with no Gates section', () => {
  expect(refusal('# Repo\n')).toContain('AGENTS.md: no ## Gates section');
});

test('parseGates refuses a Gates section with no gates block', () => {
  expect(refusal('## Gates\n\nnone yet\n')).toContain('no gates block');
});

test('parseGates refuses two gates blocks', () => {
  const two = `${doc('lint: x')}\n${fence}gates\ntests: y\n${fence}\n`;
  expect(refusal(two)).toContain('one gates block');
});

test('parseGates refuses an unknown role', () => {
  expect(refusal(doc('deploy: x'))).toContain('unknown gate role deploy');
});

test('parseGates refuses a role given twice', () => {
  expect(refusal(doc('lint: x', 'lint: y'))).toContain('lint twice');
});

test('parseGates refuses a fast gate without {files}', () => {
  expect(refusal(doc('fast: biome check'))).toContain('fast needs {files}');
});

test('parseGates refuses {files} outside the fast gate', () => {
  expect(refusal(doc('lint: x {files}'))).toContain('only fast takes {files}');
});

test('parseGates refuses a line with no role', () => {
  expect(refusal(doc('bun test'))).toContain('bad gate line: bun test');
});

test('parseGates refuses an empty command', () => {
  expect(refusal(doc('tests:'))).toContain('bad gate line: tests:');
});

test('parseGates reads a long file; its length is only a warning', () => {
  const long = `${doc('lint: x')}${'\n'.repeat(agentsLimit)}`;
  expect(parseGates(long, 'AGENTS.md')).toEqual({
    lint: 'x',
  });
});

test('the Gates section speaks to any agent, naming no tool', () => {
  const section = gatesSection({
    fast: 'lint {files}',
  });
  expect(section).not.toMatch(/igor/i);
  expect(section).toContain(
    'Check every change with these; one `role: command` per line. '
      + '`{files}` stands for the files you changed.',
  );
});

test('the Gates section ends at the next heading', () => {
  const text = `${doc('lint: x')}## Later\n\n${fence}gates\nbad\n${fence}\n`;
  expect(parseGates(text, 'AGENTS.md')).toEqual({
    lint: 'x',
  });
});

test('gatesSection lists the roles in their order', () => {
  const section = gatesSection({
    install: 'i',
    tests: 't',
    types: 'y',
  });
  expect(section.split('\n').filter((l) => /^[a-z]+: /.test(l))).toEqual([
    'install: i',
    'types: y',
    'tests: t',
  ]);
});

test('withGates replaces only the Gates section', () => {
  const gates = doc('lint: x').slice('# Repo\n\n'.length);
  const text = `# Repo\n\n## Before\n\nb\n\n${gates}## After\n\na\n`;
  const out = withGates(text, {
    tests: 'y',
  });
  expect(out).toContain('## Before\n\nb\n');
  expect(out).toContain('## After\n\na\n');
  expect(out).not.toContain('lint: x');
  expect(parseGates(out, 'AGENTS.md')).toEqual({
    tests: 'y',
  });
});

test('withGates appends a Gates section after a blank line', () => {
  const out = withGates('# Repo\n\nwords\n', {
    lint: 'x',
  });
  expect(out.startsWith('# Repo\n\nwords\n\n## Gates\n')).toBe(true);
  expect(parseGates(out, 'AGENTS.md')).toEqual({
    lint: 'x',
  });
});

test('withGates starts an empty file with the section', () => {
  expect(withGates('', {}).startsWith('## Gates\n')).toBe(true);
});
