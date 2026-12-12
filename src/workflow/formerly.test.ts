import { expect, test } from 'bun:test';
import change from './change.json';
import { currentName, loadWorkflow } from './index.ts';

function withFormerly(formerly: unknown): unknown {
  return {
    ...change,
    steps: change.steps.map((s, i) =>
      i === 0
        ? {
            ...s,
            formerly,
          }
        : s,
    ),
  };
}

test('a step answers to the names it formerly had', () => {
  const workflow = loadWorkflow(
    withFormerly([
      'idea',
    ]),
  );
  expect(currentName(workflow, 'idea')).toBe('brainstorm');
  expect(currentName(workflow, 'build')).toBe('build');
  expect(currentName(loadWorkflow(change), 'shape')).toBe('brainstorm');
});

test('loading refuses a former name that is still a step', () => {
  const patched = withFormerly([
    'approve',
  ]);
  expect(() => loadWorkflow(patched)).toThrow(
    'step brainstorm was formerly approve, which is still a step',
  );
});

test('loading refuses former names that are not a list', () => {
  const patched = withFormerly('idea');
  expect(() => loadWorkflow(patched)).toThrow(
    'step brainstorm formerly must be a list of names',
  );
});
