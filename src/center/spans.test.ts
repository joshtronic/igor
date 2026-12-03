import { expect, test } from 'bun:test';
import { fit, paint, plain, span } from './spans.ts';

test('fit pads a short line to the width', () => {
  expect(plain(fit([span('ab')], 5))).toBe('ab   ');
});

test('fit cuts a long line and marks the cut', () => {
  expect(plain(fit([span('abc'), span('defg', 'green')], 5))).toBe('abcd…');
});

test('paint colors spans and resets after each', () => {
  expect(paint([span('■', 'green'), span(' x')], true)).toBe(
    '\x1b[38;5;114m■\x1b[0m x',
  );
});

test('paint without color uses each span’s bare text', () => {
  expect(paint([span('■', 'blue', '▣'), span(' x')], false)).toBe('▣ x');
});
