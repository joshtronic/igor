import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move, settle } from '../item/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { runCommand } from './commands.ts';
import type { Env, Io } from './ctx.ts';

const demoDir = join(import.meta.dir, '../demo');

const ideas: [
  string,
  string[],
][] = [
  [
    'api',
    [
      'Add a health check endpoint',
      'Rate-limit the login route',
    ],
  ],
  [
    'site',
    [
      'Add a dark mode',
      '--after 3 Remember the chosen theme',
    ],
  ],
];

function git(dir: string, ...args: string[]): void {
  Bun.spawnSync(
    [
      'git',
      '-c',
      'user.name=Igor demo',
      '-c',
      'user.email=noreply@igor.bot',
      '-c',
      'commit.gpgsign=false',
      '-C',
      dir,
      ...args,
    ],
    {
      stderr: 'ignore',
      stdout: 'ignore',
    },
  );
}

function repoAt(code: string, name: string): string {
  const repo = join(code, name);
  const origin = join(code, `${name}.git`);
  mkdirSync(repo, {
    recursive: true,
  });
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), `# ${name}\n`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'start');
  git(code, 'init', '-q', '--bare', '-b', 'main', origin);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'remote', 'set-head', 'origin', 'main');
  return repo;
}

function said(): undefined {
  return undefined;
}

const quiet: Io = {
  err: said,
  out: said,
  sleep: Bun.sleep,
  stdin: Bun.stdin.text.bind(Bun.stdin),
};

function fakeGh(dir: string): string {
  mkdirSync(dir, {
    recursive: true,
  });
  const bin = join(dir, 'gh');
  const script = join(demoDir, 'fake-gh.ts');
  writeFileSync(
    bin,
    `#!/bin/sh\nexec "${process.execPath}" "${script}" "${dir}" "$@"\n`,
  );
  chmodSync(bin, 0o755);
  return bin;
}

function prepared(root: string): Env {
  const configDir = join(root, 'config');
  mkdirSync(configDir, {
    recursive: true,
  });
  writeFileSync(join(configDir, 'claude-token'), 'demo\n', {
    mode: 0o600,
  });
  return {
    configDir,
    claudeBin: join(demoDir, 'fake-claude.ts'),
    cwd: root,
    ghBin: fakeGh(join(root, 'gh')),
    stateDir: join(root, 'state'),
  };
}

async function seeded(env: Env, name: string, list: string[]): Promise<void> {
  const repo = repoAt(join(env.cwd, 'code'), name);
  await runCommand(
    [
      'init',
      repo,
      '--forge',
      'github',
      '--gate',
      'tests=true',
    ],
    env,
    quiet,
  );
  for (const idea of list) {
    await runCommand(
      [
        'idea',
        ...idea.split(' '),
      ],
      {
        ...env,
        cwd: repo,
      },
      quiet,
    );
  }
}

const later: [
  string,
  string,
][] = [
  [
    'api',
    'Log slow requests',
  ],
  [
    'site',
    'Add a sitemap',
  ],
  [
    'api',
    'Cache the user lookups',
  ],
  [
    'site',
    'Add a page for missing links',
  ],
];

export async function nextIdea(
  env: Record<string, string>,
  root: string,
  count: number,
): Promise<void> {
  const [project = 'api', idea = ''] = later[count % later.length] ?? [];
  await runCommand(
    [
      'idea',
      idea,
    ],
    {
      configDir: env.IGOR_CONFIG_DIR ?? '',
      cwd: join(root, 'code', project),
      stateDir: env.IGOR_STATE_DIR ?? '',
    },
    quiet,
  );
}

function shapeFirsts(stateDir: string): void {
  const store = openStore(stateDir);
  for (const itemId of [
    1,
    2,
  ]) {
    const { title } = itemState(store, changeWorkflow, itemId);
    settle(store, changeWorkflow, itemId, {
      doneWhen: [
        `${title}: done`,
      ],
      goal: title,
      tests: [],
      tier: 'low',
    });
    move(store, changeWorkflow, itemId, 'success');
  }
  store.close();
}

export async function seedDemo(root: string): Promise<Record<string, string>> {
  const env = prepared(root);
  for (const [name, list] of ideas) {
    await seeded(env, name, list);
  }
  shapeFirsts(env.stateDir);
  return {
    IGOR_CLAUDE_BIN: env.claudeBin ?? '',
    IGOR_CONFIG_DIR: env.configDir,
    IGOR_FAKE_DELAY: '4000',
    IGOR_GH_BIN: env.ghBin ?? '',
    IGOR_STATE_DIR: env.stateDir,
    IGOR_TMUX_SOCKET: 'igor-demo',
  };
}
