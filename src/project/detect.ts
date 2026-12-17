import type { Forge } from '../forge/index.ts';
import { forgeOf, hostOf } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';

export type Origin = {
  forge: Forge | undefined;
  host: string;
};

export function originOf(repo: string): Origin | undefined {
  const url = gitOutput(repo, [
    'remote',
    'get-url',
    'origin',
  ])?.trim();
  return url
    ? {
        forge: forgeOf(url),
        host: hostOf(url) ?? url,
      }
    : undefined;
}
