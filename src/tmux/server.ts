import { rmSync } from 'node:fs';
import { join } from 'node:path';

export function socketPath(
  name: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return join(env.TMUX_TMPDIR ?? '/tmp', `tmux-${process.getuid?.()}`, name);
}

export function stopServer(name: string): void {
  Bun.spawnSync(
    [
      'tmux',
      '-L',
      name,
      'kill-server',
    ],
    {
      stderr: 'pipe',
      stdout: 'pipe',
    },
  );
  rmSync(socketPath(name), {
    force: true,
  });
}
