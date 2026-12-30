import { readFileSync } from 'node:fs';
import { isRecord } from '../json/index.ts';
import type { GithubApp } from './github-app.ts';
import { call, jwtOf } from './github-app.ts';

export const appPermissions: Record<string, 'read' | 'write'> = {
  actions: 'read',
  checks: 'read',
  contents: 'write',
  metadata: 'read',
  pull_requests: 'write',
  statuses: 'read',
};

export function newAppLink(): string {
  const query = new URLSearchParams({
    ...appPermissions,
    public: 'false',
    url: 'https://github.com/joshtronic/igor',
    webhook_active: 'false',
  });
  return `https://github.com/settings/apps/new?${query}`;
}

const rank: Record<string, number> = {
  admin: 3,
  read: 1,
  write: 2,
};

export type AppCheck = {
  installs: string[];
  missing: string[];
  settings: string;
  slug: string;
};

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function missingOf(granted: unknown): string[] {
  const have = isRecord(granted) ? granted : {};
  return Object.entries(appPermissions).flatMap(([name, wanted]) => {
    const got = textOf(have[name]);
    return (rank[got] ?? 0) >= (rank[wanted] ?? 0)
      ? []
      : [
          `${name}: ${wanted}${got === '' ? '' : ` (has ${got})`}`,
        ];
  });
}

function settingsOf(app: Record<string, unknown>, slug: string): string {
  const owner = isRecord(app.owner) ? app.owner : {};
  const login = textOf(owner.login);
  return owner.type === 'Organization'
    ? `https://github.com/organizations/${login}/settings/apps/${slug}`
    : `https://github.com/settings/apps/${slug}`;
}

export function checkApp(app: GithubApp, now = new Date()): AppCheck {
  const jwt = jwtOf(app.id, readFileSync(app.key, 'utf8'), now);
  const got = call(app, jwt, '/app');
  const info = isRecord(got) ? got : {};
  const slug = textOf(info.slug);
  const list = call(app, jwt, '/app/installations?per_page=100');
  const installs = (Array.isArray(list) ? list : [])
    .filter(isRecord)
    .map((i) => (isRecord(i.account) ? textOf(i.account.login) : ''))
    .filter((login) => login !== '');
  return {
    installs,
    slug,
    missing: missingOf(info.permissions),
    settings: settingsOf(info, slug),
  };
}

function idsOf(list: unknown): number[] {
  return (Array.isArray(list) ? list : [])
    .filter(isRecord)
    .map((i) => Number(i.id))
    .filter((id) => id > 0);
}

export function appRepos(app: GithubApp, now = new Date()): string[] {
  const jwt = jwtOf(app.id, readFileSync(app.key, 'utf8'), now);
  const ids = idsOf(call(app, jwt, '/app/installations?per_page=100'));
  return ids.flatMap((id) => {
    const made = call(app, jwt, `/app/installations/${id}/access_tokens`);
    const token = isRecord(made) ? textOf(made.token) : '';
    const got = call(app, token, '/installation/repositories?per_page=100');
    const repos =
      isRecord(got) && Array.isArray(got.repositories) ? got.repositories : [];
    return repos
      .filter(isRecord)
      .map((repo) => textOf(repo.full_name))
      .filter((name) => name !== '');
  });
}
