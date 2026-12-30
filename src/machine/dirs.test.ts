import { expect, test } from 'bun:test';
import { dirsOf } from './dirs.ts';

test('igor keeps its folders under .config/igor and .local/state/igor', () => {
  expect(dirsOf({}, '/home/op')).toEqual({
    config: '/home/op/.config/igor',
    repos: '/home/op/.local/share/igor/repos',
    state: '/home/op/.local/state/igor',
  });
});

test('IGOR_CONFIG_DIR and IGOR_STATE_DIR override the folders', () => {
  const env = {
    IGOR_CONFIG_DIR: '/c',
    IGOR_REPOS_DIR: '/r',
    IGOR_STATE_DIR: '/s',
  };
  expect(dirsOf(env, '/home/op')).toEqual({
    config: '/c',
    repos: '/r',
    state: '/s',
  });
});

test('repos igor clones go in the XDG data folder', () => {
  const env = {
    XDG_DATA_HOME: '/data',
  };
  expect(dirsOf(env, '/home/op').repos).toBe('/data/igor/repos');
});
