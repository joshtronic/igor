import { afterAll, afterEach, beforeEach } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { withoutGitVars } from '../git/index.ts';
import { createItem, move } from '../item/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import type { Outcome, Workflow } from '../workflow/index.ts';

export type Scratch = {
  projectId: () => number;
  reopen: () => void;
  store: () => Store;
};

export function scratchStore(): Scratch {
  let dir = '';
  let store: Store | undefined;
  let projectId = 0;
  function current(): Store {
    if (!store) {
      throw new IgorError('store', 'the scratch store is not open');
    }
    return store;
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'igor-item-'));
    store = openStore(dir);
    projectId = store.addProject({
      name: 'igor',
      path: '/repos/igor',
    }).id;
  });
  afterEach(async () => {
    current().close();
    store = undefined;
    await rm(dir, {
      force: true,
      recursive: true,
    });
  });
  return {
    projectId: (): number => projectId,
    reopen: (): void => {
      current().close();
      store = openStore(dir);
    },
    store: current,
  };
}

const repos: string[] = [];

const gitSettings = [
  'commit.gpgsign=false',
  'core.hooksPath=/dev/null',
  'user.email=test@example.com',
  'user.name=test',
].flatMap((s) => [
  '-c',
  s,
]);

export function git(dir: string, ...args: string[]): string {
  const run = Bun.spawnSync(
    [
      'git',
      '-C',
      dir,
      ...gitSettings,
      ...args,
    ],
    {
      env: withoutGitVars(),
    },
  );
  return run.stdout.toString().trim();
}

export function scratchRepo(branch = 'main'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'igor-repo-')));
  repos.push(dir);
  git(dir, 'init', '-q', '-b', branch);
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'start');
  return dir;
}

export function buildWorktree(
  repo: string,
  stateDir: string,
  itemId: number,
): string {
  const dir = join(stateDir, 'worktrees', String(itemId));
  git(repo, 'worktree', 'add', '-q', '-b', `igor/${itemId}-build`, dir, 'main');
  return dir;
}

export function withOrigin(repo: string): string {
  const origin = realpathSync(mkdtempSync(join(tmpdir(), 'igor-origin-')));
  repos.push(origin);
  const branch = git(repo, 'symbolic-ref', '--short', 'HEAD');
  git(origin, 'init', '-q', '--bare', '-b', branch);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', branch);
  git(repo, 'remote', 'set-head', 'origin', branch);
  return repo;
}

export function hook(repo: string, name: string, script: string): void {
  const file = join(repo, '.git', 'hooks', name);
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
}

export function configFile(repo: string): string {
  return join(repo, '.igor', 'config.json');
}

export function writeConfigFile(repo: string, text: string): void {
  mkdirSync(join(repo, '.igor'), {
    recursive: true,
  });
  writeFileSync(configFile(repo), text);
}

export function writeAgents(repo: string, lines: string[] = []): void {
  writeFileSync(
    join(repo, 'AGENTS.md'),
    [
      '## Gates',
      '',
      '```gates',
      ...lines,
      '```',
      '',
    ].join('\n'),
  );
}

export function setMerge(repo: string, merge: string): void {
  const file = join(repo, '.igor', 'config.json');
  const text = readFileSync(file, 'utf8');
  writeFileSync(
    file,
    text.replace(
      '"workflow":',
      `"merge": ${JSON.stringify(merge)},\n  "workflow":`,
    ),
  );
}

export function mainMoves(repo: string, file: string, text: string): void {
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'igor-other-')));
  repos.push(other);
  git(other, 'clone', '-q', git(repo, 'remote', 'get-url', 'origin'), '.');
  writeFileSync(join(other, file), text);
  git(other, 'add', file);
  git(other, 'commit', '-q', '-m', `main changes ${file}`);
  git(other, 'push', '-q', 'origin', 'HEAD');
}

export type GhCall = {
  args: string[];
  cwd: string;
  stdin: string;
};

export type FakeGh = {
  bin: string;
  calls: () => GhCall[];
  fail: (output: string) => void;
  reply: (command: string, out: string, code?: number) => void;
};

function callOf(value: unknown): GhCall {
  const args = isRecord(value) && Array.isArray(value.args) ? value.args : [];
  return {
    args: args.map(String),
    cwd: isRecord(value) ? String(value.cwd ?? '') : '',
    stdin: isRecord(value) ? String(value.stdin ?? '') : '',
  };
}

export function fakeGh(): FakeGh {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'igor-gh-')));
  repos.push(dir);
  const fixture = join(import.meta.dir, '../demo/fake-gh.ts');
  const bin = join(dir, 'gh');
  writeFileSync(
    bin,
    `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "${dir}" "$@"\n`,
  );
  chmodSync(bin, 0o755);
  const log = join(dir, 'calls.jsonl');
  return {
    bin,
    calls: (): GhCall[] =>
      (existsSync(log) ? readFileSync(log, 'utf8') : '')
        .split('\n')
        .filter(Boolean)
        .map((line) => callOf(parseJson(line, log))),
    fail: (output): void => writeFileSync(join(dir, 'fail'), output),
    reply: (command, out, code = 0): void =>
      writeFileSync(
        join(dir, `${command.replace(' ', '-')}.json`),
        JSON.stringify({
          code,
          out,
        }),
      ),
  };
}

afterAll(() => {
  for (const dir of repos.splice(0)) {
    rmSync(dir, {
      force: true,
      recursive: true,
    });
  }
});

export function itemAt(
  scratch: Scratch,
  workflow: Workflow,
  outcomes: Outcome[],
  idea = 'Dark mode',
): number {
  const id = createItem(scratch.store(), scratch.projectId(), idea);
  for (const outcome of outcomes) {
    move(scratch.store(), workflow, id, outcome);
  }
  return id;
}

export function fakePlanner(dir: string, plans: string[]): string {
  const log = join(dir, 'calls');
  const bin = join(dir, 'claude');
  const steps = plans
    .map(
      (plan, index) =>
        `[ "$n" = ${index + 1} ] && mkdir -p .igor-plans`
        + ` && printf '%s' '${plan}' > .igor-plans/p.md`,
    )
    .join('\n');
  writeFileSync(
    bin,
    [
      '#!/bin/sh',
      `printf '%s\\n' "$@" "--" >> '${log}'`,
      `n=$(grep -c '^--$' '${log}')`,
      steps,
      'exit 0',
    ].join('\n'),
  );
  chmodSync(bin, 0o755);
  return bin;
}

export function gatesPlan(...gates: string[]): string {
  return [
    '# Gates',
    '',
    '```gates',
    ...gates,
    '```',
    '',
  ].join('\n');
}
