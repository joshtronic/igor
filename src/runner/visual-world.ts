import { readFileSync, writeFileSync } from 'node:fs';
import { configFile, setGates } from '../testing/index.ts';
import type { World } from './world.ts';

const server =
  'Bun.serve({port: Number(process.env.PORT), fetch: () => new Response("")})';

export const serve = `"${process.execPath}" -e '${server}'`;

export function visualAt(world: World, pages: string[], run?: string): void {
  setGates(world.repo, [
    'tests: true',
    ...(run === undefined
      ? []
      : [
          `run: ${run}`,
        ]),
  ]);
  const file = configFile(world.repo);
  const visual = JSON.stringify({
    pages,
    url: 'http://localhost:3000',
  });
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '"workflow":',
      `"visual": ${visual},\n  "workflow":`,
    ),
  );
}
