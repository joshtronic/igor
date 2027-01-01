export const forges = [
  'github',
  'gitlab',
  'forgejo',
] as const;

export type Forge = (typeof forges)[number];

const known: Record<string, Forge> = {
  'codeberg.org': 'forgejo',
  'github.com': 'github',
  'gitlab.com': 'gitlab',
};

export const forgeNames: Record<Forge, string> = {
  forgejo: 'Forgejo',
  github: 'GitHub',
  gitlab: 'GitLab',
};

export function hostOf(url: string): string | undefined {
  const scp = /^[^/@:]+@([^/:]+):/.exec(url);
  if (scp) {
    return scp[1];
  }
  return /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/.exec(url)?.[1];
}

export function forgeOf(url: string): Forge | undefined {
  return known[hostOf(url) ?? ''];
}

export function isForge(value: unknown): value is Forge {
  return forges.some((f) => f === value);
}

export type { PrArtifacts } from './body.ts';

export { prBody, scorecard } from './body.ts';
export type { Body, BodyRequest, EvidenceCommands } from './evidence.ts';
export { evidenceBody } from './evidence.ts';
export type { Found, Opened, PrRequest, PrResult } from './github.ts';
export { closePr, findOpenPr, openPr, reopenPr } from './github.ts';

export type { Checks, Merged } from './merge.ts';

export { mergePr, prChecks } from './merge.ts';
export type { ReviewNote, ReviewSnapshot } from './review.ts';
export { reviewSnapshot } from './review.ts';
