import { expect, test } from 'bun:test';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { reviewFromSidebar } from './review-sidebar.ts';

const scratch = scratchStore();

test('enter on a waiting review opens PR details in a tmux popup', () => {
  const id = itemAt(scratch, changeWorkflow, []);
  const calls: string[][] = [];
  const result = reviewFromSidebar(
    scratch.store(),
    id,
    (...args) => `igor ${args.join(' ')}`,
    (args) => {
      calls.push(args);
      return {
        ok: true,
        out: '',
      };
    },
    () => 'interactive session',
  );
  expect(result).toBe(`#${id} review details`);
  expect(calls[0]).toContain('display-popup');
  expect(calls[0]?.at(-1)).toContain(`igor show ${id} | sed`);
});

test('enter on requested changes opens the interactive session', () => {
  const id = itemAt(scratch, changeWorkflow, []);
  scratch.store().append({
    data: {
      decision: 'CHANGES_REQUESTED',
    },
    itemId: id,
    type: 'review.decision',
  });
  let opened = false;
  let popupOpened = false;
  const result = reviewFromSidebar(
    scratch.store(),
    id,
    () => 'igor',
    () => {
      popupOpened = true;
      return {
        ok: true,
        out: '',
      };
    },
    () => {
      opened = true;
      return 'interactive session';
    },
  );
  expect(result).toBe('interactive session');
  expect(opened).toBe(true);
  expect(popupOpened).toBe(false);
});

test('the sidebar reports popup failures', () => {
  const id = itemAt(scratch, changeWorkflow, []);
  const result = reviewFromSidebar(
    scratch.store(),
    id,
    () => 'igor',
    () => ({
      ok: false,
      out: 'no tmux client',
    }),
    () => 'unexpected session',
  );
  expect(result).toBe('no tmux client');
});
