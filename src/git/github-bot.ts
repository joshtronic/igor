import { readFileSync } from 'node:fs';
import { isRecord } from '../json/index.ts';
import type { GithubApp } from './github-app.ts';
import { appEnv, call, fail, jwtOf, tokenOf } from './github-app.ts';

type Bot = {
  email: string;
  name: string;
};

const known: {
  bot?: Bot;
} = {};

export function forgetBot(): void {
  known.bot = undefined;
}

function botOf(app: GithubApp, owner: string, now: Date): Bot {
  if (known.bot) {
    return known.bot;
  }
  const jwt = jwtOf(app.id, readFileSync(app.key, 'utf8'), now);
  const made = call(app, jwt, '/app');
  const slug = isRecord(made) ? made.slug : undefined;
  if (typeof slug !== 'string') {
    return fail('GitHub sent no App name');
  }
  const name = `${slug}[bot]`;
  const token = tokenOf(app, owner, now);
  const user = call(app, token, `/users/${encodeURIComponent(name)}`);
  const id = isRecord(user) ? Number(user.id) : 0;
  if (!(id > 0)) {
    return fail(`GitHub has no user ${name}`);
  }
  known.bot = {
    name,
    email: `${id}+${name}@users.noreply.github.com`,
  };
  return known.bot;
}

export function botEnv(
  dir: string,
  now = new Date(),
): Record<string, string | undefined> {
  return appEnv(dir, (app, owner) => {
    const { email, name } = botOf(app, owner, now);
    return {
      GIT_AUTHOR_EMAIL: email,
      GIT_AUTHOR_NAME: name,
      GIT_COMMITTER_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'commit.gpgsign',
      GIT_CONFIG_VALUE_0: 'false',
    };
  });
}
