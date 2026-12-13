import { closeSync, openSync } from 'node:fs';
import { dirname } from 'node:path';

export function detachWorker(log: string): number {
  const stateDir = dirname(log);
  const fd = openSync(log, 'a');
  const child = Bun.spawn(
    [
      process.execPath,
      Bun.main,
      'worker',
      'run',
    ],
    {
      cwd: stateDir,
      detached: true,
      env: {
        ...process.env,
        IGOR_STATE_DIR: stateDir,
      },
      stdio: [
        'ignore',
        fd,
        fd,
      ],
    },
  );
  child.unref();
  closeSync(fd);
  return child.pid;
}
