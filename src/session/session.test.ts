import { expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createItem, itemState } from '../item/index.ts';
import type { Permissions } from '../machine/index.ts';
import { git } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Setup } from './bench.ts';
import { createSetup } from './bench.ts';
import { openSession } from './index.ts';

function open(
  setup: Setup,
  permissions: Permissions = 'auto',
): Promise<string> {
  return openSession(
    {
      permissions,
      bin: setup.bin,
      stateDir: setup.stateDir,
      store: setup.store,
      workflow: changeWorkflow,
    },
    setup.itemId,
  );
}

const writesPlan =
  'mkdir -p .igor-plans && printf "# Plan\\n" > .igor-plans/reminders.md';

const planMode = [
  '--permission-mode',
  'plan',
  '--settings',
  '{"plansDirectory":".igor-plans"}',
];

function named(setup: Setup): string[] {
  const project = setup.store.projects()[0]?.name ?? '';
  return [
    '-n',
    `${project} · #${setup.itemId} Reminders`,
  ];
}

test('a first session opens claude in the item worktree', async () => {
  const setup = createSetup('true');
  await open(setup);
  const [call] = setup.calls();
  const [cwd, flag, id, ...rest] = call ?? [];
  expect(cwd).toBe(
    realpathSync(join(setup.stateDir, 'worktrees', String(setup.itemId))),
  );
  expect(flag).toBe('--session-id');
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(rest.slice(0, 2)).toEqual(named(setup));
  expect(rest.slice(2, 6)).toEqual(planMode);
  expect(rest[6]).toContain('Reminders');
  expect(call).not.toContain('--remote-control');
});

test('a new idea with no text is brainstormed from scratch', async () => {
  const setup = createSetup('true');
  const projectId = setup.store.projects()[0]?.id ?? 0;
  await open({
    ...setup,
    itemId: createItem(setup.store, projectId, '', 'new idea'),
  });
  const prompt = setup.calls()[0]?.slice(9).join(' ') ?? '';
  expect(prompt).toContain('a new idea for this project, from scratch.');
  expect(prompt).not.toContain('The idea:');
});

function newIdea(setup: Setup): Setup {
  const projectId = setup.store.projects()[0]?.id ?? 0;
  return {
    ...setup,
    itemId: createItem(setup.store, projectId, '', 'new idea'),
  };
}

function titleAfter(script: string): Promise<string> {
  const setup = newIdea(createSetup(script));
  return open(setup).then(
    () => itemState(setup.store, changeWorkflow, setup.itemId).title,
  );
}

function writes(file: string, body: string): string {
  return `mkdir -p .igor-plans && printf "${body}" > .igor-plans/${file}`;
}

test("a new idea takes its title from the spec's first heading", async () => {
  const both = `${writesPlan} && ${writes('z.md', '# Later\\n')}`;
  expect(await titleAfter(both)).toBe('Plan');
  const later = writes('a.md', 'intro\\n#  Reminders \\n# Later\\n');
  expect(await titleAfter(later)).toBe('Reminders');
});

test('a spec with no heading leaves the new idea untitled', async () => {
  expect(await titleAfter(writes('a.md', '## Steps\\n'))).toBe('new idea');
});

test('a second session resumes the first', async () => {
  const setup = createSetup('true');
  await open(setup);
  await open(setup);
  const [first, second] = setup.calls();
  expect(second?.slice(1)).toEqual([
    '--resume',
    first?.[2] ?? '',
    ...named(setup),
    ...planMode,
  ]);
});

test('the session name carries the project and the title', async () => {
  const setup = createSetup('true');
  await open(setup);
  const project = setup.store.projects()[0]?.name;
  const name = setup.calls()[0]?.[4] ?? '';
  expect(project).toBeTruthy();
  expect(name.startsWith(`${project} · `)).toBe(true);
  expect(name.endsWith(`#${setup.itemId} Reminders`)).toBe(true);
});

test('the plan from plan mode settles the spec', async () => {
  const setup = createSetup(writesPlan);
  const said = await open(setup);
  const state = itemState(setup.store, changeWorkflow, setup.itemId);
  expect(said).toBe(
    `#${setup.itemId} spec settled from 1 file; now at approve`,
  );
  expect(state.step).toBe('approve');
  expect(state.title).toBe('Reminders');
  expect(state.artifacts.spec).toMatchObject({
    files: {
      'reminders.md': '# Plan\n',
    },
  });
});

test('a session that writes no markdown settles nothing', async () => {
  const setup = createSetup('printf "x" > notes.txt');
  const said = await open(setup);
  expect(said).toBe(
    `#${setup.itemId} has no plan yet; enter picks the session back up`,
  );
  expect(itemState(setup.store, changeWorkflow, setup.itemId).step).toBe(
    'brainstorm',
  );
});

test('a session past shaping leaves the item where it is', async () => {
  const setup = createSetup(writesPlan);
  await open(setup);
  const said = await open(setup);
  expect(said).toBe(`#${setup.itemId} session closed; still at approve`);
  expect(itemState(setup.store, changeWorkflow, setup.itemId).step).toBe(
    'approve',
  );
});

test('plan mode stays in shaping', async () => {
  const setup = createSetup(writesPlan);
  await open(setup);
  await open(setup);
  const [shaping, later] = setup.calls();
  expect(shaping?.join(' ')).toContain(planMode.join(' '));
  expect(later?.slice(1, 3)).toEqual([
    '--resume',
    shaping?.[2] ?? '',
  ]);
  expect(later?.slice(-2)).toEqual([
    '--permission-mode',
    'auto',
  ]);
});

test('a dangerous session past shaping skips permissions', async () => {
  const setup = createSetup(writesPlan);
  await open(setup, 'dangerous');
  await open(setup, 'dangerous');
  const [shaping, later] = setup.calls();
  expect(shaping?.join(' ')).toContain(
    [
      ...planMode,
      '--allow-dangerously-skip-permissions',
    ].join(' '),
  );
  expect(shaping).not.toContain('--dangerously-skip-permissions');
  expect(later?.slice(-1)).toEqual([
    '--dangerously-skip-permissions',
  ]);
});

test("the plans folder never reaches the item's commits", async () => {
  const setup = createSetup(writesPlan);
  await open(setup);
  const tree = join(setup.stateDir, 'worktrees', String(setup.itemId));
  expect(git(tree, 'check-ignore', '.igor-plans/reminders.md')).toBe(
    '.igor-plans/reminders.md',
  );
});
