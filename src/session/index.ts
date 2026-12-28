import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { createWorktree } from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { baseOf, itemState, move, retitle, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Engines, Permissions } from '../machine/index.ts';
import { localRules, readConfig } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { isNeedingYou, needsYouPrompt } from './needs-you.ts';
import type { Opening } from './pi-session.ts';
import { piSessionArgs, piSessionEnv, sessionModel } from './pi-session.ts';
import { ignorePlans, plansDir } from './plans.ts';

export type SessionDeps = {
  permissions: Permissions;
  stateDir: string;
  store: Store;
  workflow: Workflow;
  bin?: string;
  configDir?: string;
  engine?: Engines;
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

export const planMode = [
  '--permission-mode',
  'plan',
  '--settings',
  JSON.stringify({
    plansDirectory: plansDir,
  }),
];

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

function modeArgs(deps: SessionDeps, step: string): string[] {
  const isDangerous = deps.permissions === 'dangerous';
  if (isSpecStep(deps.workflow, step)) {
    return isDangerous
      ? [
          ...planMode,
          '--allow-dangerously-skip-permissions',
        ]
      : planMode;
  }
  return isDangerous
    ? [
        '--dangerously-skip-permissions',
      ]
    : [
        '--permission-mode',
        'auto',
      ];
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

function named(name: string): string[] {
  return [
    '-n',
    name,
  ];
}

function promptFor(deps: SessionDeps, item: ItemState, base: string): string[] {
  if (isSpecStep(deps.workflow, item.step)) {
    return [
      brainstormPrompt(deps.store, item),
    ];
  }
  return isNeedingYou(item)
    ? [
        needsYouPrompt(item, base),
      ]
    : [];
}

function opening(deps: SessionDeps, item: ItemState, base: string): Opening {
  const known = sessionOf(deps.store, item.id);
  const name = sessionLabel(deps.store, item);
  const isSpec = isSpecStep(deps.workflow, item.step);
  if (known) {
    return {
      isSpec,
      name,
      id: known,
      isNew: false,
      prompt: [],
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
    isSpec,
    name,
    isNew: true,
    prompt: promptFor(deps, item, base),
  };
}

function claudeArgs(
  deps: SessionDeps,
  item: ItemState,
  at: Opening,
  rules: string,
): string[] {
  return [
    at.isNew ? '--session-id' : '--resume',
    at.id,
    ...named(at.name),
    ...modeArgs(deps, item.step),
    ...(rules === ''
      ? []
      : [
          '--append-system-prompt',
          rules,
        ]),
    ...at.prompt,
  ];
}

function finish(deps: SessionDeps, itemId: number, worktree: string): string {
  const { step } = itemState(deps.store, deps.workflow, itemId);
  if (!isSpecStep(deps.workflow, step)) {
    return `#${itemId} session closed; still at ${step}`;
  }
  const plans = join(worktree, plansDir);
  const docs = existsSync(plans)
    ? readdirSync(plans)
        .filter((f) => f.endsWith('.md'))
        .toSorted()
    : [];
  if (docs.length === 0) {
    return `#${itemId} has no plan yet; enter picks the session back up`;
  }
  const files = Object.fromEntries(
    docs.map((f) => [
      f,
      readFileSync(join(plans, f), 'utf8'),
    ]),
  );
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
  ignorePlans(path);
  const branch = baseOf(deps.store, deps.workflow, item, cfg.defaultBranch);
  const at = opening(deps, item, `origin/${branch}`);
  const isPi = deps.engine === 'pi';
  const plans = at.isSpec ? join(path, plansDir) : undefined;
  const claude = Bun.spawn(
    isPi
      ? [
          deps.piBin ?? 'pi',
          ...sessionModel(deps.configDir),
          ...piSessionArgs(at, rules),
        ]
      : [
          deps.bin ?? 'claude',
          ...sessionModel(deps.configDir),
          ...claudeArgs(deps, item, at, rules),
        ],
    {
      cwd: path,
      env: isPi ? piSessionEnv(path, plans) : process.env,
      stdio: [
        'inherit',
        'inherit',
        'inherit',
      ],
    },
  );
  await claude.exited;
  return finish(deps, itemId, path);
}

export type { Opening } from './pi-session.ts';
export {
  piSessionArgs,
  piSessionEnv,
  planBrief,
  sessionModel,
} from './pi-session.ts';
export { ignorePlans, plansDir } from './plans.ts';
