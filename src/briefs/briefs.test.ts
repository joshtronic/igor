import { expect, test } from 'bun:test';
import { briefs } from './index.ts';

test('the slice brief tells the agent how to cut', () => {
  expect(briefs().slice).toContain('igor cut "<title>" "<summary>"');
});

test('the build brief tells the agent how to cut', () => {
  expect(briefs().build).toContain('igor cut "<title>" "<summary>"');
});
