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

test("the build brief keeps the agent out of the project's rules", () => {
  expect(briefs().build).toContain('Do not change AGENTS.md or CLAUDE.md');
});
