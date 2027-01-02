import { expect, test } from 'bun:test';
import { briefs } from './index.ts';

test('the build brief tells the agent how to cut', () => {
  expect(briefs().build).toContain('igor cut "<title>" "<summary>"');
});

test('the build brief asks for tests that fail before the change', () => {
  expect(briefs().build).toContain(
    'your change proves nothing: fix it until it fails',
  );
});

test('onboarding does not use AGENTS.md as a source for gates', () => {
  const expected = [
    'Never use AGENTS.md',
    'as a source for gates',
  ].join(' ');
  expect(briefs().onboard).toContain(expected);
});

test("the build brief keeps the agent out of the project's rules", () => {
  expect(briefs().build).toContain('Do not change AGENTS.md');
});

test('the review brief grades A to F, with a file and line per note', () => {
  const review = briefs().review ?? '';
  expect(review).toContain('- A: ready to merge.');
  expect(review).toContain('- F: the change is broken or unsafe.');
  expect(review).toContain('Each note names a file and line');
});
