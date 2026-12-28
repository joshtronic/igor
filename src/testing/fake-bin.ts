import { afterAll } from 'bun:test';
import {
  chmodSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made: string[] = [];

export function fakeBin(
  name: string,
  hasDir: boolean,
): [
  string,
  string,
] {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `igor-${name}-`)));
  made.push(dir);
  const fixture = join(import.meta.dir, `../demo/fake-${name}.ts`);
  const bin = join(dir, name);
  const first = hasDir ? ` "${dir}"` : '';
  writeFileSync(
    bin,
    `#!/bin/sh\nexec "${process.execPath}" "${fixture}"${first} "$@"\n`,
  );
  chmodSync(bin, 0o755);
  return [
    bin,
    dir,
  ];
}

export function fakeChromium(): string {
  return fakeBin('chromium', false)[0];
}

afterAll(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, {
      force: true,
      recursive: true,
    });
  }
});
