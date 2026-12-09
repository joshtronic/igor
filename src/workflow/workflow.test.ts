import { expect, test } from 'bun:test';
import change from './change.json';
import type { Workflow } from './index.ts';
import { loadWorkflow, nextStep } from './index.ts';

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
  const w = minimal();
  return {
    ...w,
    steps: w.steps.map((s, i) =>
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
  expect(workflow.first).toBe('shape');
  expect(workflow.steps.map((s) => s.name)).toEqual([
    'shape',
    'approve',
    'build',
    'slice',
    'feature',
    'gates',
    'proof',
    'pr',
    'review',
    'ship',
  ]);
});

test('proof goes on to pr, and an opened PR waits at review', () => {
  expect(nextStep(workflow, 'proof', 'success')).toBe('pr');
  expect(nextStep(workflow, 'pr', 'success')).toBe('review');
});

test('a branch behind main goes back to gates', () => {
  expect(nextStep(workflow, 'pr', 'behind')).toBe('gates');
});

test('pushback at approve goes back to shape', () => {
  expect(nextStep(workflow, 'approve', 'pushback')).toBe('shape');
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
    'igor',
    'operator',
    'igor',
    'igor',
    'feature',
    'gates',
    'proof',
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
      'shape',
      'spec',
    ],
    [
      'build',
      'build',
    ],
    [
      'slice',
      'slices',
    ],
  ]);
});

test('a valid minimal workflow loads', () => {
  expect(loadWorkflow(minimal()).name).toBe('w');
});

test('loading refuses an edge to a missing step', () => {
  const w = patchStep(0, {
    next: {
      success: 'nowhere',
    },
  });
  expect(() => loadWorkflow(w)).toThrow(/nowhere/);
});

test('loading refuses a duplicate step name', () => {
  const w = minimal();
  const twice = {
    ...w,
    steps: [
      ...w.steps,
      w.steps[1],
    ],
  };
  expect(() => loadWorkflow(twice)).toThrow(/duplicate step b/);
});

test('loading refuses an unknown actor type', () => {
  const w = patchStep(1, {
    actor: {
      type: 'intern',
    },
  });
  expect(() => loadWorkflow(w)).toThrow(/actor/);
});

test('loading refuses an actor that is a bare string', () => {
  const w = patchStep(1, {
    actor: 'operator',
  });
  expect(() => loadWorkflow(w)).toThrow(/actor/);
});

test('loading refuses the old role actor', () => {
  const w = patchStep(0, {
    actor: {
      role: 'pm',
      type: 'role',
    },
  });
  expect(() => loadWorkflow(w)).toThrow(/unknown type "role"/);
});

test('loading refuses an actor with extra fields', () => {
  const w = patchStep(1, {
    actor: {
      model: 'x',
      type: 'operator',
    },
  });
  expect(() => loadWorkflow(w)).toThrow(/model/);
});

test('loading refuses a missing first step', () => {
  const { first: _, ...w } = minimal();
  expect(() => loadWorkflow(w)).toThrow(/first/);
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
  const w = patchStep(1, {
    next: {
      maybe: 'a',
    },
  });
  expect(() => loadWorkflow(w)).toThrow(/maybe/);
});

test('loading refuses next that is not an object', () => {
  const w = patchStep(0, {
    next: 'b',
  });
  expect(() => loadWorkflow(w)).toThrow(/step a next must be an object/);
});

test('loading refuses a step that is not an object', () => {
  const w = {
    ...minimal(),
    steps: [
      'a',
    ],
  };
  expect(() => loadWorkflow(w)).toThrow(/each step must be an object/);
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

test('gates, proof, pr and ship leave an artifact; feature none', () => {
  const made = workflow.steps
    .filter((s) => s.actor.type !== 'igor' && s.actor.type !== 'operator')
    .map((s) => [
      s.name,
      s.artifact,
    ]);
  expect(made).toEqual([
    [
      'feature',
      undefined,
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
      'pr',
      'pr',
    ],
    [
      'ship',
      'ship',
    ],
  ]);
});
