import { expect, test } from 'bun:test';
import type { Event } from '../store/index.ts';
import { duration, statsReport } from './index.ts';

const now = new Date('2026-12-28T12:00:00.000Z');

let ids = 0;

function at(daysAgo: number, itemId: number, type: string, data = {}): Event {
  ids += 1;
  return {
    data,
    itemId,
    type,
    createdAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(),
    id: ids,
  };
}

function build(
  daysAgo: number,
  itemId: number,
  model: string,
  isOk: boolean,
): Event {
  return at(daysAgo, itemId, 'run.recorded', {
    made: {
      model,
      engine: 'pi',
    },
    result: {
      outcome: isOk ? 'success' : 'failure',
    },
    spent: {
      seconds: 120,
      tokens: 1_500,
      turns: 4,
    },
    step: 'build',
  });
}

function stop(itemId: number, outcome: string, cost = 0): Event {
  return at(1, itemId, 'run.recorded', {
    made: {
      engine: 'pi',
      model: 'openrouter/deepseek/deepseek-v4.1-flash',
    },
    result: {
      outcome,
    },
    spent: {
      cost,
    },
    step: 'grade-correctness',
  });
}

const week: Event[] = [
  at(10, 4, 'item.created'),
  at(10, 4, 'item.moved', {
    from: 'feature',
    to: 'done',
  }),
  at(30, 9, 'item.created'),
  build(30, 9, 'old', true),
  at(3, 1, 'item.created'),
  build(3, 1, 'qwen3:8b', false),
  at(3, 1, 'item.moved', {
    back: {
      by: 'gate',
    },
    from: 'gates',
    to: 'build',
  }),
  build(3, 1, 'qwen3:8b', true),
  at(2, 1, 'item.moved', {
    from: 'approve',
    to: 'pr',
    waited: 5_400,
  }),
  at(2, 1, 'pushback.opened', {
    note: 'Name the  flag\nfor what it does',
    step: 'approve',
  }),
  at(2, 1, 'item.moved', {
    back: {
      by: 'operator',
    },
    from: 'land',
    to: 'build',
    waited: 40,
  }),
  at(1, 1, 'item.moved', {
    from: 'feature',
    to: 'done',
  }),
  at(2, 2, 'item.created'),
  build(2, 2, 'qwen3:8b', true),
  at(1, 2, 'item.moved', {
    from: 'feature',
    to: 'done',
  }),
  at(1, 3, 'item.created'),
  at(2, 2, 'run.recorded', {
    step: 'gates',
  }),
  build(1, 3, 'gemma3', false),
  stop(3, 'usage_limit'),
  stop(3, 'usage_limit'),
  stop(3, 'auth_failed'),
  stop(3, 'api_unavailable', 1.5),
  at(1, 3, 'run.recorded', {
    made: {
      engine: 'pi',
      model: 'github-copilot/gpt-5',
    },
    spent: {
      cost: 0.004,
    },
    step: 'grade-security',
  }),
  at(1, 3, 'item.abandoned'),
];

test('stats count a week of items, send-backs, waits and models', () => {
  expect(statsReport(week, now, 7)).toEqual([
    'Last 7 days, since 2026-12-21',
    'Items: 3 started · 2 merged · 1 abandoned',
    'First pass: 1 of 2 merged with nothing sent back (50%)',
    'Per merged item: 1.5 builds · 2,250 tokens · 3m of runs',
    'Sent back 2 times: gate 1, operator 1',
    'Waiting on you: 2 waits, median 40s, longest 1h 30m (#1 at approve)',
    'Stops: 2 usage limits, 1 sign-in, 1 outage',
    'Cost pi counted: openrouter $1.50, github-copilot <$0.01',
    'Builds by model:',
    '  pi/qwen3:8b: 3 runs, 2 succeeded, 1 of 2 merged first pass, '
      + '1,500 tokens and 4 turns on average',
    '  pi/gemma3: 1 run, 0 succeeded, 1,500 tokens and 4 turns on average',
    'Your latest notes:',
    '  #1 approve: Name the flag for what it does',
  ]);
});

test('a quiet day says so on each line', () => {
  expect(statsReport(week, new Date('2027-02-01T00:00:00Z'), 1)).toEqual([
    'Last 1 day, since 2027-01-31',
    'Items: 0 started · 0 merged · 0 abandoned',
    'Nothing merged',
    'Nothing sent back',
    'Nothing waited on you',
    'No stops',
    'No cost counted',
    'No builds',
    'No notes from you',
  ]);
  expect(duration(59)).toBe('59s');
  expect(duration(600)).toBe('10m');
});

test('a window past a week adds a line per week', () => {
  expect(statsReport(week, now, 14).slice(-3)).toEqual([
    'By week:',
    '  2026-12-14: 1 merged, 1 first pass, 0 sent back, 0 builds',
    '  2026-12-21: 2 merged, 1 first pass, 2 sent back, 4 builds',
  ]);
});
