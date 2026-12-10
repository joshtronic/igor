import { expect, test } from 'bun:test';

test('a test may run past the 5-second default', async () => {
  await Bun.sleep(5_100);
  expect(true).toBe(true);
});
