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
import { itemState, move, settle } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { readConfig } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';

export type SessionDeps = {
  stateDir: string;
  store: Store;
  workflow: Workflow;
  bin?: string;
};

function recorded(s: Store, itemId: number, type: string): unknown[] {
  return s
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

function sessionOf(s: Store, itemId: number): string | undefined {
  return text(recorded(s, itemId, 'session.opened').at(-1), 'sessionId');
}

const plansDir = '.igor-plans';

const planMode = [
  '--permission-mode',
  'plan',
  '--settings',
  JSON.stringify({
    plansDirectory: plansDir,
  }),
];

function isSpecStep(w: Workflow, step: string): boolean {
  return w.steps.find((x) => x.name === step)?.artifact === 'spec';
}

function shapePrompt(s: Store, item: ItemState): string {
  const idea = text(recorded(s, item.id, 'item.created')[0], 'idea') ?? '';
  return [
    `Shape item #${item.id}, "${item.title}", into a spec and a plan.`,
    'Brainstorm it with me first, then present the spec and the plan as',
    'your plan. Igor settles it when I exit.',
    '',
    'The idea:',
    idea,
  ].join('\n');
}

function claudeArgs(d: SessionDeps, item: ItemState): string[] {
  const known = sessionOf(d.store, item.id);
  const mode = isSpecStep(d.workflow, item.step) ? planMode : [];
  if (known) {
    return [
      '--resume',
      known,
      ...mode,
    ];
  }
  const sessionId = randomUUID();
  d.store.append({
    data: {
      sessionId,
      step: item.step,
    },
    itemId: item.id,
    type: 'session.opened',
  });
  const prompt = isSpecStep(d.workflow, item.step)
    ? [
        shapePrompt(d.store, item),
      ]
    : [];
  return [
    '--session-id',
    sessionId,
    '-n',
    `#${item.id} ${item.step}`,
    ...mode,
    ...prompt,
  ];
}

function finish(d: SessionDeps, itemId: number, worktree: string): string {
  const { step } = itemState(d.store, d.workflow, itemId);
  if (!isSpecStep(d.workflow, step)) {
    return `#${itemId} session closed; still at ${step}`;
  }
  const plans = join(worktree, plansDir);
  const docs = existsSync(plans)
    ? readdirSync(plans).filter((f) => f.endsWith('.md'))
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
  settle(d.store, d.workflow, itemId, {
    files,
    sessionId: sessionOf(d.store, itemId),
  });
  const now = move(d.store, d.workflow, itemId, 'success').step;
  const count = `${docs.length} file${docs.length === 1 ? '' : 's'}`;
  return `#${itemId} spec settled from ${count}; now at ${now}`;
}

function ignorePlans(worktree: string): void {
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
  d: SessionDeps,
  itemId: number,
): Promise<string> {
  const item = itemState(d.store, d.workflow, itemId);
  const project = d.store.projects().find((p) => p.id === item.projectId);
  if (!project) {
    throw new IgorError('session', `item #${itemId} has no project`);
  }
  const base = `origin/${readConfig(project.path).defaultBranch}`;
  const { path } = createWorktree(project.path, d.stateDir, item, base);
  ignorePlans(path);
  const claude = Bun.spawn(
    [
      d.bin ?? 'claude',
      ...claudeArgs(d, item),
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
  return finish(d, itemId, path);
}
