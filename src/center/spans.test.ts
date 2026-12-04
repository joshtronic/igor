import { expect, test } from 'bun:test';
import { fit, paint, plain, span } from './spans.ts';

test('fit pads a short line to the width', () => {
  expect(
    plain(
      fit(
        [
          span('ab'),
        ],
        5,
      ),
    ),
  ).toBe('ab   ');
});

test('fit cuts a long line and marks the cut', () => {
  expect(
    plain(
      fit(
        [
          span('abc'),
          span('defg', 'green'),
        ],
        5,
      ),
    ),
  ).toBe('abcd…');
});

test('paint colors spans and resets after each', () => {
  expect(
    paint(
      [
        span('■', 'green'),
        span(' x'),
      ],
      true,
    ),
  ).toBe('\x1b[32m■\x1b[0m x');
});

test('paint without color uses each span’s bare text', () => {
  expect(
    paint(
      [
        span('■', 'blue', '▣'),
        span(' x'),
      ],
      false,
    ),
  ).toBe('▣ x');
});

test('colors come from the terminal’s own 16, so its theme applies', () => {
  const styles = [
    'accent',
    'blue',
    'green',
    'grey',
    'red',
    'yellow',
  ] as const;
  for (const style of styles) {
    expect(
      paint(
        [
          span('x', style),
        ],
        true,
      ),
    ).not.toContain('38;5;');
  }
});
