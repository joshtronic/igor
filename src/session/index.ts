import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { createWorktree, gitOutput } from '../git/index.ts';
import type { ItemState } from '../item/index.ts';
import { itemState, move, retitle, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import type { Permissions } from '../machine/index.ts';
import { readConfig } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type SessionDeps = {
  permissions: Permissions;
  stateDir: string;
  store: Store;
  workflow: Workflow;
  bin?: string;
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

export const plansDir = '.igor-plans';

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

function remoteControl(name: string): string[] {
  return [
    '--remote-control',
    name,
    '-n',
    name,
  ];
}

function claudeArgs(deps: SessionDeps, item: ItemState): string[] {
  const known = sessionOf(deps.store, item.id);
  const mode = modeArgs(deps, item.step);
  const names = remoteControl(sessionLabel(deps.store, item));
  if (known) {
    return [
      '--resume',
      known,
      ...names,
      ...mode,
    ];
  }
  const sessionId = randomUUID();
  deps.store.append({
    data: {
      sessionId,
      step: item.step,
    },
    itemId: item.id,
    type: 'session.opened',
  });
  const prompt = isSpecStep(deps.workflow, item.step)
    ? [
        brainstormPrompt(deps.store, item),
      ]
    : [];
  return [
    '--session-id',
    sessionId,
    ...names,
    ...mode,
    ...prompt,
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

export function ignorePlans(worktree: string): void {
  const common =
    gitOutput(worktree, [
      'rev-parse',
      '--path-format=absolute',
      '--git-common-dir',
    ])?.trim() ?? join(worktree, '.git');
  const info = join(common, 'info');
  const exclude = join(info, 'exclude');
  const line = `/${plansDir}/`;
  mkdirSync(info, {
    recursive: true,
  });
  const listed = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
  if (!listed.split('\n').includes(line)) {
    const gap = listed === '' || listed.endsWith('\n') ? '' : '\n';
    appendFileSync(exclude, `${gap}${line}\n`);
  }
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
  const base = `origin/${readConfig(project.path).defaultBranch}`;
  const { path } = createWorktree(project.path, deps.stateDir, item, base);
  ignorePlans(path);
  const claude = Bun.spawn(
    [
      deps.bin ?? 'claude',
      ...claudeArgs(deps, item),
    ],
    {
      cwd: path,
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
