import { expect, test } from 'bun:test';
import { bodyProblems } from './pr-body.ts';

const sha = 'abc1234';

function body(evidenceSha: string, ciSha: string, size = '+10 −5'): string {
  return [
    'Intro.',
    '## Evidence',
    `On \`${evidenceSha}\`.`,
    '### Changes',
    `📏 3 files changed, ${size} (1 test file)`,
    '### CI',
    `✅ \`check\` pass on \`${ciSha}\`: https://example.com/run`,
  ].join('\n\n');
}

test('a body whose evidence and CI name the pushed commit passes', () => {
  expect(bodyProblems(body(sha, sha), sha)).toEqual([]);
});

test('evidence from another commit is refused', () => {
  expect(bodyProblems(body('def5678', sha), sha)).toEqual([
    'evidence ran on def5678, but the branch is at abc1234',
  ]);
});

test('CI from another commit is refused', () => {
  expect(bodyProblems(body(sha, 'def5678'), sha)).toEqual([
    'CI ran on def5678, but the branch is at abc1234',
  ]);
});

test('a body without evidence or CI is refused', () => {
  expect(bodyProblems('Intro only.', sha)).toEqual([
    'the body has no evidence line',
    'the body has no size line',
    'the body has no CI line',
  ]);
});

test('failing CI is refused even on the right commit', () => {
  const failed = body(sha, sha).replace('✅ `check` pass', '❌ `check` fail');
  expect(bodyProblems(failed, sha)).toEqual([
    'CI did not pass',
  ]);
});

test('a full sha is compared by its short form', () => {
  expect(bodyProblems(body(sha, sha), `${sha}${'0'.repeat(33)}`)).toEqual([]);
});

test('a quoted evidence or CI line in the intro is not the real one', () => {
  const quoted = body('def5678', 'def5678').replace('Intro.\n\n', '');
  const real = body(sha, sha).replace('Intro.', `Intro.\n\n${quoted}`);
  expect(bodyProblems(real, sha)).toEqual([]);
  const wrong = body('def5678', 'def5678').replace('Intro.', body(sha, sha));
  expect(bodyProblems(wrong, sha)).toHaveLength(2);
});

test('a PR over 400 changed lines is refused', () => {
  expect(bodyProblems(body(sha, sha, '+300 −101'), sha)).toEqual([
    'the PR changes 401 lines; the limit is 400',
  ]);
});

test('a PR of exactly 400 changed lines passes', () => {
  expect(bodyProblems(body(sha, sha, '+300 −100'), sha)).toEqual([]);
});

function withRows(rows: string[]): string {
  return body(sha, sha).replace(
    `On \`${sha}\`.`,
    `On \`${sha}\`.\n\n| Section | Result |\n| --- | --- |\n${rows.join('\n')}`,
  );
}

test('evidence with a failed gate, suite or checks is refused', () => {
  const failed = withRows([
    '| [Red](#evidence-red) | ❌ 2 of 2 fail before the change |',
    '| [Green](#evidence-green) | ✅ 2 of 2 pass |',
    '| [Gate](#evidence-gate) | ❌ 3 of 4 steps pass |',
    '| [Checks](#evidence-checks) | ❌ 20 of 21 pass, 1 finding |',
  ]);
  expect(bodyProblems(failed, sha)).toEqual([
    'the evidence shows Gate failed',
    'the evidence shows Checks failed',
  ]);
});

test('a failed row quoted in the intro is not the evidence', () => {
  const quoted = '| [Gate](#evidence-gate) | ❌ 3 of 4 steps pass |';
  const clean = withRows([
    '| [Gate](#evidence-gate) | ✅ 4 of 4 steps pass |',
  ]).replace('Intro.', `Intro.\n\n${quoted}`);
  expect(bodyProblems(clean, sha)).toEqual([]);
});

test('a size over 400 that all came through merged PRs passes', () => {
  const merged = body(sha, sha, '+500 −20').replace(
    '(1 test file)',
    '(1 test file), all through 3 merged PRs',
  );
  expect(bodyProblems(merged, sha)).toEqual([]);
});

test('a size over 400 without merged PRs is refused', () => {
  expect(bodyProblems(body(sha, sha, '+500 −20'), sha)).toEqual([
    'the PR changes 520 lines; the limit is 400',
  ]);
});

test('a PR that breaks its commit-type test rule is refused', () => {
  const rule = "a feat/fix PR's tests should fail first";
  const flagged = withRows([
    '| [Red](#evidence-red) | ⚠️ 0 of 1 fail before the change, 0 skipped |',
    '| [Test rule](#evidence-test-rule) | ❌ 1 of 1 pass before the change; '
      + `${rule} |`,
  ]);
  expect(bodyProblems(flagged, sha)).toEqual([
    'the evidence shows Test rule failed',
  ]);
});
