import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Engine, RunRequest, RunResult } from '../engine/index.ts';
import { fakeEngine } from '../engine/index.ts';
import { createItem, itemState, move, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Where } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import type { FakeGh } from '../testing/index.ts';
import {
  fakeChromium,
  fakeFfmpeg,
  fakeGh,
  git,
  scratchRepo,
  withOrigin,
} from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { workOnce } from './index.ts';

export const workflow = changeWorkflow;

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

export function builds(req: RunRequest): RunResult {
  writeFileSync(join(req.cwd, 'feature.txt'), 'dark\n');
  return ok({
    commit: 'feat: add a dark mode toggle',
    pushbacks: [],
    summary: 'Added the toggle.',
  })(req);
}

export function graded(grade: string, notes: unknown[] = []): Script {
  const play = ok({
    grade,
    notes,
  });
  return {
    'grade-correctness': play,
    'grade-fit': play,
    'grade-security': play,
  };
}

export const happy: Script = {
  build: builds,
};

export function registered(
  store: Store,
  where?: Partial<Where>,
): {
  projectId: number;
  repo: string;
} {
  const repo = withOrigin(scratchRepo());
  const gates = {
    tests: 'true',
  };
  return {
    repo,
    projectId: initProject(store, repo, gates, 'github', where).id,
  };
}

function scripted(script: Script, seen: RunRequest[]): Engine {
  return fakeEngine(
    Object.fromEntries(
      Object.entries({
        ...graded('A'),
        ...script,
      }).map(([name, play]) => [
        name,
        (req: RunRequest): RunResult => {
          seen.push(req);
          return play(req);
        },
      ]),
    ),
  );
}

export function createWorld(where?: Partial<Where>): World {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-runner-'));
  const store = openStore(stateDir);
  const { projectId, repo } = registered(store, where);
  git(repo, 'checkout', '-q', '-b', 'operator');
  const itemId = createItem(store, projectId, 'Add a dark mode');
  const seen: RunRequest[] = [];
  const gh = fakeGh();
  const browserBin = fakeChromium();
  const ffmpegBin = fakeFfmpeg();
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
        browserBin,
        ffmpegBin,
        projectId,
        stateDir,
        store,
        briefs: {
          build: 'You build.',
        },
        configDir: where?.configDir,
        engine: scripted(script, seen),
        ghBin: gh.bin,
        now: () => clock.now,
      }),
  };
}

export function leftovers(world: World): string[] {
  const left = [
    existsSync(join(world.stateDir, 'worktrees', '1')) ? 'worktree' : '',
    existsSync(join(world.stateDir, 'scratch', '1')) ? 'scratch' : '',
    git(world.repo, 'branch', '--list', 'igor/1-*') === ''
      ? ''
      : 'local branch',
  ];
  return left.filter(Boolean);
}

export function step(world: World): string {
  return itemState(world.store, workflow, world.itemId).step;
}

export function stuck(world: World): string | null {
  return itemState(world.store, workflow, world.itemId).stuck;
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

export function specced(world: World, itemId = world.itemId): void {
  settle(world.store, workflow, itemId, spec);
  move(world.store, workflow, itemId, 'success');
}

export function ready(world: World, itemId = world.itemId): void {
  specced(world, itemId);
  move(world.store, workflow, itemId, 'approve');
}

export function started(world: World, itemId = world.itemId): void {
  ready(world, itemId);
  move(world.store, workflow, itemId, 'go');
}

export function toBuild(world: World): Promise<void> {
  started(world);
  return Promise.resolve();
}

export async function toReview(world: World, build = happy): Promise<void> {
  await toBuild(world);
  await world.work(build);
  for (let i = 0; i < 4; i += 1) {
    await world.work();
  }
}

export function lastMove(world: World): string {
  const moved = world.store
    .events({
      itemId: world.itemId,
    })
    .filter((e) => e.type === 'item.moved')
    .at(-1);
  return JSON.stringify(moved?.data);
}

export async function provedOf(
  world: World,
  build = happy,
): Promise<Record<string, unknown>> {
  await toBuild(world);
  await world.work(build);
  for (let i = 0; i < 2; i += 1) {
    await world.work();
  }
  const proof = itemState(world.store, workflow, world.itemId).artifacts.proof;
  return isRecord(proof) ? proof : {};
}
