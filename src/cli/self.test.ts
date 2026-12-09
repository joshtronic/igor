import { expect, test } from 'bun:test';
import { selfCommand } from './self.ts';

const me = `'${process.execPath}' '${Bun.main}'`;

test('the self command runs this igor with its state dir', () => {
  expect(selfCommand('/state', undefined, 'hook', '--item', '3')).toBe(
    `env IGOR_STATE_DIR='/state' ${me} 'hook' '--item' '3'`,
  );
});

test('the self command carries the tmux socket and quotes quotes', () => {
  expect(selfCommand("/it's", 'sock', 'board')).toBe(
    `env IGOR_STATE_DIR='/it'\\''s' IGOR_TMUX_SOCKET='sock' ${me} 'board'`,
  );
});
