import { expect, test } from 'bun:test';
import change from './change.json';
import { currentName, loadWorkflow } from './index.ts';

const workflow = loadWorkflow(change);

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
  expect(currentName(workflow, 'shape')).toBe('brainstorm');
  expect(currentName(workflow, 'build')).toBe('build');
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
  const patched = withFormerly('shape');
  expect(() => loadWorkflow(patched)).toThrow(
    'step brainstorm formerly must be a list of names',
  );
});
