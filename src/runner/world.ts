import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunRequest, RunResult } from '../engine/index.ts';
import { fakeEngine } from '../engine/index.ts';
import { createItem, itemState, move } from '../item/index.ts';
import { initProject } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import type { FakeGh } from '../testing/index.ts';
import { fakeGh, git, scratchRepo, withOrigin } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { workOnce } from './index.ts';

export const w = changeWorkflow;

export const spec = {
  doneWhen: [
    'the toggle works',
  ],
  goal: 'A dark mode',
  tests: [
    {
      catches: 'the toggle does nothing',
      name: 'toggle flips the theme',
    },
  ],
  tier: 'low',
};

export type Script = Record<string, (req: RunRequest) => RunResult>;

export type World = {
  clock: {
    now: Date;
  };
  gh: FakeGh;
  itemId: number;
  repo: string;
  seen: RunRequest[];
  stateDir: string;
  store: Store;
  work: (script?: Script, projectId?: number) => ReturnType<typeof workOnce>;
};

export function ok(artifact: unknown): (req: RunRequest) => RunResult {
  return (req) => ({
    artifact,
    log: req.logPath,
    result: 'success',
  });
}

function builds(req: RunRequest): RunResult {
  writeFileSync(join(req.cwd, 'feature.txt'), 'dark\n');
  return ok({
    commit: 'feat: add a dark mode toggle',
    pushbacks: [],
    summary: 'Added the toggle.',
  })(req);
}

export const happy: Script = {
  build: builds,
  shape: ok(spec),
};

export function registered(store: Store): {
  projectId: number;
  repo: string;
} {
  const repo = withOrigin(scratchRepo());
  const gates = [
    {
      cmd: [
        'true',
      ],
      name: 'tests',
    },
  ];
  return {
    repo,
    projectId: initProject(store, repo, gates, 'github').id,
  };
}

export function world(): World {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-runner-'));
  const store = openStore(stateDir);
  const { projectId, repo } = registered(store);
  git(repo, 'checkout', '-q', '-b', 'operator');
  const itemId = createItem(store, projectId, 'Add a dark mode');
  const seen: RunRequest[] = [];
  const gh = fakeGh();
  const clock = {
    now: new Date('2026-12-04T08:00:00.000Z'),
  };
  return {
    clock,
    gh,
    itemId,
    repo,
    seen,
    stateDir,
    store,
    work: (script = happy, projectId = undefined) =>
      workOnce({
        projectId,
        stateDir,
        store,
        briefs: {
          build: 'You build.',
          shape: 'You shape.',
          slice: 'You slice.',
        },
        engine: fakeEngine(
          Object.fromEntries(
            Object.entries(script).map(([name, play]) => [
              name,
              (req: RunRequest): RunResult => {
                seen.push(req);
                return play(req);
              },
            ]),
          ),
        ),
        ghBin: gh.bin,
        now: () => clock.now,
      }),
  };
}

export function leftovers(x: World): string[] {
  const left = [
    existsSync(join(x.stateDir, 'worktrees', '1')) ? 'worktree' : '',
    existsSync(join(x.stateDir, 'scratch', '1')) ? 'scratch' : '',
    git(x.repo, 'branch', '--list', 'igor/1-*') === '' ? '' : 'local branch',
  ];
  return left.filter(Boolean);
}

export function step(x: World): string {
  return itemState(x.store, w, x.itemId).step;
}

export function stuck(x: World): string | null {
  return itemState(x.store, w, x.itemId).stuck;
}

export function fails(result: RunResult['result'], extra = {}): Script {
  return {
    ...happy,
    build: (req) => ({
      result,
      log: req.logPath,
      reason: `the ${result}`,
      ...extra,
    }),
  };
}

export async function toBuild(x: World): Promise<void> {
  await x.work();
  move(x.store, w, x.itemId, 'approve');
}

export async function toReview(x: World): Promise<void> {
  await toBuild(x);
  for (let i = 0; i < 4; i += 1) {
    await x.work();
  }
}
