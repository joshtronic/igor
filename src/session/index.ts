import { randomUUID } from 'node:crypto';
import { IgorError } from '../errors/index.ts';
import { createWorktree } from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { baseOf, itemState, move, retitle, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { localRules, readConfig } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { isNeedingYou, needsYouPrompt } from './needs-you.ts';
import type { Opening } from './pi-session.ts';
import { piSessionArgs, piSessionEnv, sessionModel } from './pi-session.ts';
import { planFiles, plansDir } from './plans.ts';

export type SessionDeps = {
  stateDir: string;
  store: Store;
  workflow: Workflow;
  configDir?: string;
  piBin?: string;
};

function recorded(store: Store, itemId: number, type: string): unknown[] {
  return store
    .events({
      itemId,
    })
    .filter((e) => e.type === type)
    .map((e) => e.data);
}

function text(data: unknown, field: string): string | undefined {
  const value = isRecord(data) ? data[field] : undefined;
  return typeof value === 'string' ? value : undefined;
}

function sessionOf(store: Store, itemId: number): string | undefined {
  return text(recorded(store, itemId, 'session.opened').at(-1), 'sessionId');
}

function isSpecStep(workflow: Workflow, step: string): boolean {
  return workflow.steps.find((x) => x.name === step)?.artifact === 'spec';
}

export function sessionLabel(store: Store, item: ItemState): string {
  const project = store.projects().find((p) => p.id === item.projectId);
  return `${project?.name ?? '?'} · #${item.id} ${item.title}`;
}

function ideaOf(store: Store, itemId: number): string {
  return text(recorded(store, itemId, 'item.created')[0], 'idea') ?? '';
}

function headingOf(files: Record<string, string>): string | undefined {
  const lines = Object.values(files).flatMap((body) => body.split('\n'));
  return lines
    .find((l) => l.startsWith('# ') && l.slice(2).trim() !== '')
    ?.slice(2);
}

function brainstormPrompt(store: Store, item: ItemState): string {
  const idea = ideaOf(store, item.id);
  if (idea === '') {
    return [
      `Brainstorm item #${item.id} with me: a new idea for this project,`,
      'from scratch. Ask me what I have in mind, shape it with me, then',
      'present the spec and the plan as your plan. Igor settles it when I',
      'exit.',
    ].join('\n');
  }
  return [
    `Brainstorm item #${item.id}, "${item.title}", into a spec and a plan.`,
    'Brainstorm it with me first, then present the spec and the plan as',
    'your plan. Igor settles it when I exit.',
    '',
    'The idea:',
    idea,
  ].join('\n');
}

function promptFor(deps: SessionDeps, item: ItemState, base: string): string[] {
  if (isSpecStep(deps.workflow, item.step)) {
    return [
      brainstormPrompt(deps.store, item),
    ];
  }
  return isNeedingYou(item)
    ? [
        needsYouPrompt(item, base, deps.store),
      ]
    : [];
}

function opening(deps: SessionDeps, item: ItemState, base: string): Opening {
  const known = sessionOf(deps.store, item.id);
  const name = sessionLabel(deps.store, item);
  const plans = isSpecStep(deps.workflow, item.step)
    ? {
        plans: plansDir(deps.stateDir, String(item.id)),
      }
    : {};
  if (known) {
    return {
      name,
      id: known,
      isNew: false,
      prompt: item.step === 'review' ? promptFor(deps, item, base) : [],
      ...plans,
    };
  }
  const id = randomUUID();
  deps.store.append({
    data: {
      sessionId: id,
      step: item.step,
    },
    itemId: item.id,
    type: 'session.opened',
  });
  return {
    id,
    name,
    isNew: true,
    prompt: promptFor(deps, item, base),
    ...plans,
  };
}

function finish(deps: SessionDeps, itemId: number): string {
  const { step } = itemState(deps.store, deps.workflow, itemId);
  if (!isSpecStep(deps.workflow, step)) {
    return `#${itemId} session closed; still at ${step}`;
  }
  const files = planFiles(plansDir(deps.stateDir, String(itemId)));
  const docs = Object.keys(files);
  if (docs.length === 0) {
    return `#${itemId} has no plan yet; enter picks the session back up`;
  }
  const heading = headingOf(files);
  if (heading && ideaOf(deps.store, itemId) === '') {
    retitle(deps.store, itemId, heading);
  }
  settle(deps.store, deps.workflow, itemId, {
    files,
    sessionId: sessionOf(deps.store, itemId),
  });
  const now = move(deps.store, deps.workflow, itemId, 'success').step;
  const count = `${docs.length} file${docs.length === 1 ? '' : 's'}`;
  return `#${itemId} spec settled from ${count}; now at ${now}`;
}

export async function openSession(
  deps: SessionDeps,
  itemId: number,
): Promise<string> {
  const item = itemState(deps.store, deps.workflow, itemId);
  const project = deps.store.projects().find((p) => p.id === item.projectId);
  if (!project) {
    throw new IgorError('session', `item #${itemId} has no project`);
  }
  const cfg = readConfig(project.path, deps.configDir);
  const rules = localRules(cfg.rulesFile).trim();
  const base = `origin/${cfg.defaultBranch}`;
  const { path } = createWorktree(project.path, deps.stateDir, item, base);
  const branch = baseOf(deps.store, deps.workflow, item, cfg.defaultBranch);
  const at = opening(deps, item, `origin/${branch}`);
  const session = Bun.spawn(
    [
      deps.piBin ?? 'pi',
      ...sessionModel(deps.configDir, deps.piBin),
      ...piSessionArgs(at, rules),
    ],
    {
      cwd: path,
      env: piSessionEnv(path, at.plans),
      stdio: [
        'inherit',
        'inherit',
        'inherit',
      ],
    },
  );
  await session.exited;
  return finish(deps, itemId);
}

export type { Opening } from './pi-session.ts';
export {
  piSessionArgs,
  piSessionEnv,
  planBrief,
  plansEnv,
  sessionModel,
} from './pi-session.ts';
export { planFiles, plansDir } from './plans.ts';
