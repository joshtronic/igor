import { join } from 'node:path';

export type Dirs = {
  config: string;
  repos: string;
  state: string;
};

export function dirsOf(
  env: Record<string, string | undefined>,
  home: string,
): Dirs {
  return {
    config: env.IGOR_CONFIG_DIR ?? join(home, '.config/igor'),
    repos:
      env.IGOR_REPOS_DIR
      ?? join(env.XDG_DATA_HOME ?? join(home, '.local/share'), 'igor/repos'),
    state: env.IGOR_STATE_DIR ?? join(home, '.local/state/igor'),
  };
}
