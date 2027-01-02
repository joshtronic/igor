import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createItem, itemState } from '../item/index.ts';
import { git } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Setup } from './bench.ts';
import { createSetup } from './bench.ts';
import { openSession } from './index.ts';

function open(setup: Setup): Promise<string> {
  return openSession(
    {
      piBin: setup.bin,
      stateDir: setup.stateDir,
      store: setup.store,
      workflow: changeWorkflow,
    },
    setup.itemId,
  );
}

const writesPlan = 'printf "# Plan\\n" > "$IGOR_PLANS/reminders.md"';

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
  return `printf "${body}" > "$IGOR_PLANS/${file}"`;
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
  const setup = createSetup(`[ -z "$IGOR_PLANS" ] || ${writesPlan}`);
  await open(setup);
  const said = await open(setup);
  expect(said).toBe(`#${setup.itemId} session closed; still at approve`);
  expect(itemState(setup.store, changeWorkflow, setup.itemId).step).toBe(
    'approve',
  );
});

test("a session's plans stay out of the repo", async () => {
  const setup = createSetup(writesPlan);
  await open(setup);
  const tree = join(setup.stateDir, 'worktrees', String(setup.itemId));
  const plan = join(setup.stateDir, 'plans', String(setup.itemId));
  expect(readdirSync(plan)).toEqual([
    'reminders.md',
  ]);
  expect(git(tree, 'status', '--porcelain')).toBe('');
  const common = git(
    tree,
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  );
  const exclude = join(common.trim(), 'info', 'exclude');
  const listed = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
  expect(listed).not.toContain('plans');
});
