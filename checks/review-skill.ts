import { resolve } from 'node:path';
import { skillDiff } from './skill-diff.ts';
import sources from './skill-sources.json';
import { upstreamDiff } from './skill-sources.ts';

function download(url: string): Promise<Response> {
  return fetch(url, {
    headers: {
      Accept: url.startsWith('https://api.github.com/')
        ? 'application/vnd.github.sha'
        : 'text/plain',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
}

const [name, source, ...extra] = process.argv.slice(2);

if (!name && !source) {
  for (const item of sources) {
    try {
      process.stdout.write(await upstreamDiff(item, download));
    } catch (error) {
      console.error(item.repo, String(error));
      process.exitCode = 1;
    }
  }
} else if (name && source && !extra.length) {
  const diff = skillDiff(resolve(import.meta.dir, '..'), name, resolve(source));
  process.stdout.write(diff || 'No changes.\n');
} else {
  console.error('Usage: bun run skill-diff [<name> <candidate-directory>]');
  process.exitCode = 2;
}
