import { expect, test } from 'bun:test';
import { IgorError } from './index.ts';

test('messages start with the area in brackets', () => {
  const error = new IgorError('workflow', 'step b has an unknown actor');
  expect(error.message).toBe('[workflow] step b has an unknown actor');
  expect(error.area).toBe('workflow');
  expect(error).toBeInstanceOf(Error);
});
