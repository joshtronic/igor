import { join } from 'node:path';

export type Dirs = {
  config: string;
  state: string;
};

export function dirsOf(
  env: Record<string, string | undefined>,
  home: string,
): Dirs {
  return {
    config: env.IGOR_CONFIG_DIR ?? join(home, '.config/igor'),
    state: env.IGOR_STATE_DIR ?? join(home, '.local/state/igor'),
  };
}
