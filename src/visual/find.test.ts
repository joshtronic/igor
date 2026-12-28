import { expect, test } from 'bun:test';
import { findBrowser } from './find.ts';

test('the browser is found on the PATH, then in macOS apps', () => {
  expect(
    findBrowser(
      (bin) => (bin === 'google-chrome' ? '/usr/bin/google-chrome' : null),
      () => false,
    ),
  ).toBe('/usr/bin/google-chrome');
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  expect(
    findBrowser(
      () => null,
      (path) => path === chrome,
    ),
  ).toBe(chrome);
  expect(
    findBrowser(
      () => null,
      () => false,
    ),
  ).toBeUndefined();
});
