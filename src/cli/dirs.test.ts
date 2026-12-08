import { expect, test } from 'bun:test';
import { dirsOf } from './dirs.ts';

test('igor keeps its folders under .config/igor and .local/state/igor', () => {
  expect(dirsOf({}, '/home/op')).toEqual({
    config: '/home/op/.config/igor',
    state: '/home/op/.local/state/igor',
  });
});

test('IGOR_CONFIG_DIR and IGOR_STATE_DIR override the folders', () => {
  const env = {
    IGOR_CONFIG_DIR: '/c',
    IGOR_STATE_DIR: '/s',
  };
  expect(dirsOf(env, '/home/op')).toEqual({
    config: '/c',
    state: '/s',
  });
});
