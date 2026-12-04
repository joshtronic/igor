import { expect, test } from 'bun:test';
import { parseJson } from './index.ts';

test('parses valid JSON', () => {
  expect(parseJson('{"a":[1]}', 'thing')).toEqual({
    a: [
      1,
    ],
  });
});

test('says what failed to parse', () => {
  expect(() => parseJson('{nope', 'event 7 data')).toThrow(
    /^\[json\] event 7 data is not valid JSON: /,
  );
});
