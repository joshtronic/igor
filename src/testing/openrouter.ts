import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeCurl } from './fake-bin.ts';

export function openRouterBins(
  key: string,
  data?: object,
): {
  curl: string;
  dir: string;
  pi: string;
} {
  const [curl, dir] = fakeCurl();
  const pi = join(dir, 'pi');
  writeFileSync(pi, `#!/bin/sh\n[ -n '${key}' ] || exit 1\necho '${key}'\n`);
  chmodSync(pi, 0o755);
  writeFileSync(
    join(dir, 'key.json'),
    JSON.stringify({
      data,
    }),
  );
  return {
    curl,
    dir,
    pi,
  };
}
