import { expect, test } from 'bun:test';
import { briefs } from './index.ts';

test('the build brief tells the agent how to cut', () => {
  expect(briefs().build).toContain('igor cut "<title>" "<summary>"');
});
