import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';

export type Crash = {
  crashes: number;
  retryAt: number;
};

export function crashFile(stateDir: string): string {
  return join(stateDir, 'crashes.json');
}

function readCrashes(file: string): Record<string, Crash> {
  if (!existsSync(file)) {
    return {};
  }
  const data = parseJson(readFileSync(file, 'utf8'), file);
  return Object.fromEntries(
    Object.entries(isRecord(data) ? data : {}).flatMap(([name, crash]) =>
      isRecord(crash)
      && typeof crash.crashes === 'number'
      && typeof crash.retryAt === 'number'
        ? [
            [
              name,
              {
                crashes: crash.crashes,
                retryAt: crash.retryAt,
              },
            ],
          ]
        : [],
    ),
  );
}

export function writeCrash(file: string, name: string, crash: Crash): void {
  const all = {
    ...readCrashes(file),
    [name]: crash,
  };
  writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
}

export function crashFindings(stateDir: string): {
  fix: string;
  isOk: boolean;
  isOptional: boolean;
  name: string;
}[] {
  return Object.entries(readCrashes(crashFile(stateDir)))
    .filter(([, crash]) => crash.crashes >= 3)
    .map(([name, crash]) => ({
      fix:
        `crashed ${crash.crashes} times in a row; next try at `
        + `${new Date(crash.retryAt).toISOString()}; its log says why`,
      isOk: false,
      isOptional: false,
      name: `${name} worker`,
    }));
}
