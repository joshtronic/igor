import { describe, expect, test } from 'bun:test';
import change from './change.json';
import { loadWorkflow, nextStep } from './index.ts';

const workflow = loadWorkflow(change);

function minimal() {
  return {
    name: 'w',
    first: 'a',
    steps: [
      {
        name: 'a',
        actor: { type: 'role', role: 'pm' },
        next: { success: 'b' },
      },
      { name: 'b', actor: { type: 'operator' }, next: { approve: 'done' } },
    ],
  };
}

function patchStep(index: number, patch: Record<string, unknown>) {
  const w = minimal();
  return {
    ...w,
    steps: w.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)),
  };
}

describe('the change workflow', () => {
  test('loads, in order', () => {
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

  test('every actor has a type', () => {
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

  test('the roles and their artifacts', () => {
    const roles = workflow.steps.flatMap((s) =>
      s.actor.type === 'role' ? [[s.name, s.actor.role, s.artifact]] : [],
    );
    expect(roles).toEqual([
      ['shape', 'pm', 'spec'],
      ['build', 'builder', 'build'],
    ]);
  });
});

describe('loadWorkflow refuses', () => {
  test('a valid minimal workflow loads', () => {
    expect(loadWorkflow(minimal()).name).toBe('w');
  });

  test('an edge to a missing step', () => {
    const w = patchStep(0, { next: { success: 'nowhere' } });
    expect(() => loadWorkflow(w)).toThrow(/nowhere/);
  });

  test('a duplicate step name', () => {
    const w = minimal();
    const twice = { ...w, steps: [...w.steps, w.steps[1]] };
    expect(() => loadWorkflow(twice)).toThrow(/duplicate step b/);
  });

  test('an unknown actor type', () => {
    const w = patchStep(1, { actor: { type: 'intern' } });
    expect(() => loadWorkflow(w)).toThrow(/actor/);
  });

  test('an actor that is a bare string', () => {
    const w = patchStep(1, { actor: 'operator' });
    expect(() => loadWorkflow(w)).toThrow(/actor/);
  });

  test('a role actor without a role', () => {
    const w = patchStep(0, { actor: { type: 'role' } });
    expect(() => loadWorkflow(w)).toThrow(/role/);
  });

  test('an actor with extra fields', () => {
    const w = patchStep(1, { actor: { type: 'operator', model: 'x' } });
    expect(() => loadWorkflow(w)).toThrow(/model/);
  });

  test('a missing first step', () => {
    const { first: _, ...w } = minimal();
    expect(() => loadWorkflow(w)).toThrow(/first/);
  });

  test('a first step that does not exist', () => {
    expect(() => loadWorkflow({ ...minimal(), first: 'z' })).toThrow(/z/);
  });

  test('an unknown outcome', () => {
    const w = patchStep(1, { next: { maybe: 'a' } });
    expect(() => loadWorkflow(w)).toThrow(/maybe/);
  });

  test('something that is not a workflow at all', () => {
    expect(() => loadWorkflow('nope')).toThrow();
    expect(() => loadWorkflow(null)).toThrow();
  });

  test('errors name the workflow area', () => {
    expect(() => loadWorkflow(null)).toThrow(/^\[workflow\] /);
  });
});

test('asking about a step that does not exist throws', () => {
  expect(() => nextStep(workflow, 'nowhere', 'success')).toThrow(/nowhere/);
});
