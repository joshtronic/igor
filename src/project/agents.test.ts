import { expect, test } from 'bun:test';
import { parseGatePlan } from './agents.ts';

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
    parseGatePlan(text, 'the plan');
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'no refusal';
}

test('parseGatePlan reads each role and its command', () => {
  const text = doc(
    'install: bun install --frozen-lockfile',
    'fast: biome check {files}',
    'lint: bun run lint && bun run checks',
  );
  expect(parseGatePlan(text, 'the plan')).toEqual({
    fast: 'biome check {files}',
    install: 'bun install --frozen-lockfile',
    lint: 'bun run lint && bun run checks',
  });
});

test('an empty gates block parses to no gates', () => {
  expect(parseGatePlan(doc(), 'the plan')).toEqual({});
});

test('parseGatePlan refuses text with no Gates section', () => {
  expect(refusal('# Repo\n')).toContain('the plan: no ## Gates section');
});

test('parseGatePlan refuses a Gates section with no gates block', () => {
  expect(refusal('## Gates\n\nnone yet\n')).toContain('no gates block');
});

test('parseGatePlan refuses two gates blocks', () => {
  const two = `${doc('lint: x')}\n${fence}gates\ntests: y\n${fence}\n`;
  expect(refusal(two)).toContain('one gates block');
});

test('parseGatePlan refuses an unknown role', () => {
  expect(refusal(doc('deploy: x'))).toContain('unknown gate role deploy');
});

test('parseGatePlan refuses a role given twice', () => {
  expect(refusal(doc('lint: x', 'lint: y'))).toContain('lint twice');
});

test('parseGatePlan refuses a fast gate without {files}', () => {
  expect(refusal(doc('fast: biome check'))).toContain('fast needs {files}');
});

test('parseGatePlan refuses {files} outside the fast gate', () => {
  expect(refusal(doc('lint: x {files}'))).toContain('only fast takes {files}');
});

test('parseGatePlan refuses a line with no role', () => {
  expect(refusal(doc('bun test'))).toContain('bad gate line: bun test');
});

test('parseGatePlan refuses an empty command', () => {
  expect(refusal(doc('tests:'))).toContain('bad gate line: tests:');
});

test('parseGatePlan reads a long generated plan', () => {
  const long = `${doc('lint: x')}${'\n'.repeat(250)}`;
  expect(parseGatePlan(long, 'the plan')).toEqual({
    lint: 'x',
  });
});

test('the Gates section ends at the next heading', () => {
  const text = `${doc('lint: x')}## Later\n\n${fence}gates\nbad\n${fence}\n`;
  expect(parseGatePlan(text, 'the plan')).toEqual({
    lint: 'x',
  });
});
