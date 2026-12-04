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
          role: 'pm',
          type: 'role',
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
    'gates',
    'proof',
    'review',
    'ship',
  ]);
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
    'role',
    'operator',
    'role',
    'gates',
    'proof',
    'operator',
    'ship',
  ]);
});

test('the change workflow roles and their artifacts', () => {
  const roles = workflow.steps.flatMap((s) =>
    s.actor.type === 'role'
      ? [
          [
            s.name,
            s.actor.role,
            s.artifact,
          ],
        ]
      : [],
  );
  expect(roles).toEqual([
    [
      'shape',
      'pm',
      'spec',
    ],
    [
      'build',
      'builder',
      'build',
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

test('loading refuses a role actor without a role', () => {
  const w = patchStep(0, {
    actor: {
      type: 'role',
    },
  });
  expect(() => loadWorkflow(w)).toThrow(/role/);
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

test('gates, proof and ship each leave an artifact', () => {
  const made = workflow.steps
    .filter((s) => s.actor.type !== 'role' && s.actor.type !== 'operator')
    .map((s) => [
      s.name,
      s.artifact,
    ]);
  expect(made).toEqual([
    [
      'gates',
      'gates',
    ],
    [
      'proof',
      'proof',
    ],
    [
      'ship',
      'ship',
    ],
  ]);
});
