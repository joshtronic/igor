import { expect, test } from 'bun:test';
import change from './change.json';
import type { Workflow } from './index.ts';
import { isForWorker, loadWorkflow, nextStep } from './index.ts';

const workflow = loadWorkflow(change);

function minimal(): Workflow {
  return {
    first: 'a',
    name: 'w',
    steps: [
      {
        actor: {
          type: 'igor',
        },
        name: 'a',
        next: {
          success: 'b',
        },
      },
      {
        actor: {
          type: 'operator',
        },
        name: 'b',
        next: {
          approve: 'done',
        },
      },
    ],
  };
}

function patchStep(index: number, patch: Record<string, unknown>): unknown {
  const base = minimal();
  return {
    ...base,
    steps: base.steps.map((s, i) =>
      i === index
        ? {
            ...s,
            ...patch,
          }
        : s,
    ),
  };
}

test('the change workflow loads, in order', () => {
  expect(workflow.first).toBe('brainstorm');
  expect(workflow.steps.map((s) => s.name)).toEqual([
    'brainstorm',
    'approve',
    'ready',
    'build',
    'feature',
    'land',
    'gates',
    'proof',
    'grade',
    'pr',
    'review',
    'ship',
  ]);
});

test('proof goes on to grade, grade to pr, and a PR waits at review', () => {
  expect(nextStep(workflow, 'proof', 'success')).toBe('grade');
  expect(nextStep(workflow, 'grade', 'success')).toBe('pr');
  expect(nextStep(workflow, 'grade', 'fail')).toBe('build');
  expect(nextStep(workflow, 'pr', 'success')).toBe('review');
});

test('a branch behind main goes back to gates', () => {
  expect(nextStep(workflow, 'pr', 'behind')).toBe('gates');
});

test('an approved spec waits at ready until go starts the build', () => {
  expect(nextStep(workflow, 'approve', 'approve')).toBe('ready');
  expect(nextStep(workflow, 'ready', 'go')).toBe('build');
});

test('pushback at approve goes back to brainstorm', () => {
  expect(nextStep(workflow, 'approve', 'pushback')).toBe('brainstorm');
});

test('pushback at review goes back to build', () => {
  expect(nextStep(workflow, 'review', 'pushback')).toBe('build');
});

test('a failed gate goes back to build', () => {
  expect(nextStep(workflow, 'gates', 'fail')).toBe('build');
});

test('a shipped item is done', () => {
  expect(nextStep(workflow, 'ship', 'success')).toBe('done');
});

test('an outcome with no edge gives null', () => {
  expect(nextStep(workflow, 'build', 'approve')).toBeNull();
});

test('every actor in the change workflow has a type', () => {
  expect(workflow.steps.map((s) => s.actor.type)).toEqual([
    'operator',
    'operator',
    'ready',
    'igor',
    'feature',
    'operator',
    'gates',
    'proof',
    'grade',
    'pr',
    'operator',
    'ship',
  ]);
});

test('the steps igor works and their artifacts', () => {
  const igors = workflow.steps.flatMap((s) =>
    s.actor.type === 'igor'
      ? [
          [
            s.name,
            s.artifact,
          ],
        ]
      : [],
  );
  expect(igors).toEqual([
    [
      'build',
      'build',
    ],
  ]);
});

test('a valid minimal workflow loads', () => {
  expect(loadWorkflow(minimal()).name).toBe('w');
});

test('loading refuses an edge to a missing step', () => {
  const patched = patchStep(0, {
    next: {
      success: 'nowhere',
    },
  });
  expect(() => loadWorkflow(patched)).toThrow(/nowhere/);
});

test('loading refuses a duplicate step name', () => {
  const base = minimal();
  const twice = {
    ...base,
    steps: [
      ...base.steps,
      base.steps[1],
    ],
  };
  expect(() => loadWorkflow(twice)).toThrow(/duplicate step b/);
});

test('loading refuses an unknown actor type', () => {
  const patched = patchStep(1, {
    actor: {
      type: 'intern',
    },
  });
  expect(() => loadWorkflow(patched)).toThrow(/actor/);
});

test('loading refuses an actor that is a bare string', () => {
  const patched = patchStep(1, {
    actor: 'operator',
  });
  expect(() => loadWorkflow(patched)).toThrow(/actor/);
});

test('loading refuses the old role actor', () => {
  const patched = patchStep(0, {
    actor: {
      role: 'pm',
      type: 'role',
    },
  });
  expect(() => loadWorkflow(patched)).toThrow(/unknown type "role"/);
});

test('loading refuses an actor with extra fields', () => {
  const patched = patchStep(1, {
    actor: {
      model: 'x',
      type: 'operator',
    },
  });
  expect(() => loadWorkflow(patched)).toThrow(/model/);
});

test('loading refuses a missing first step', () => {
  const { first: _, ...withoutFirst } = minimal();
  expect(() => loadWorkflow(withoutFirst)).toThrow(/first/);
});

test('loading refuses a first step that does not exist', () => {
  expect(() =>
    loadWorkflow({
      ...minimal(),
      first: 'z',
    }),
  ).toThrow(/z/);
});

test('loading refuses an unknown outcome', () => {
  const patched = patchStep(1, {
    next: {
      maybe: 'a',
    },
  });
  expect(() => loadWorkflow(patched)).toThrow(/maybe/);
});

test('loading refuses next that is not an object', () => {
  const patched = patchStep(0, {
    next: 'b',
  });
  expect(() => loadWorkflow(patched)).toThrow(/step a next must be an object/);
});

test('loading refuses a step that is not an object', () => {
  const broken = {
    ...minimal(),
    steps: [
      'a',
    ],
  };
  expect(() => loadWorkflow(broken)).toThrow(/each step must be an object/);
});

test('loading refuses something that is not a workflow at all', () => {
  expect(() => loadWorkflow('nope')).toThrow();
  expect(() => loadWorkflow(null)).toThrow();
});

test('workflow errors name the workflow area', () => {
  expect(() => loadWorkflow(null)).toThrow(/^\[workflow\] /);
});

test('asking about a step that does not exist throws', () => {
  expect(() => nextStep(workflow, 'nowhere', 'success')).toThrow(/nowhere/);
});

test('feature, gates, proof, grade, pr and ship leave artifacts', () => {
  const made = workflow.steps
    .filter((s) => isForWorker(s.actor) && s.actor.type !== 'igor')
    .map((s) => [
      s.name,
      s.artifact,
    ]);
  expect(made).toEqual([
    [
      'feature',
      'feature',
    ],
    [
      'gates',
      'gates',
    ],
    [
      'proof',
      'proof',
    ],
    [
      'grade',
      'grade',
    ],
    [
      'pr',
      'pr',
    ],
    [
      'ship',
      'ship',
    ],
  ]);
});
