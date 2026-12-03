import type { Row, View } from './view.ts';

function row(
  id: number,
  project: string,
  step: string,
  over: Partial<Row>,
): Row {
  return {
    id,
    project,
    step,
    age: '1h',
    isRunning: false,
    isStuck: false,
    isWaitingOnOperator: false,
    tier: 'low',
    ...over,
  };
}

export function demoView(): View {
  return {
    cursor: 0,
    filter: '',
    instance: 'demo',
    rows: [
      row(12, 'acme/api', 'shape', { age: '12m', isWaitingOnOperator: true }),
      row(9, 'acme/site', 'review', {
        age: '3h',
        isWaitingOnOperator: true,
        tier: 'high',
      }),
      row(14, 'acme/api', 'build', {
        age: '4m',
        isRunning: true,
        tier: 'medium',
      }),
      row(7, 'acme/site', 'gates', { age: '1d', isStuck: true }),
      row(15, 'acme/cli', 'shape', { age: '1m', isRunning: true }),
      row(3, 'acme/api', 'done', { age: '2d' }),
      row(5, 'acme/cli', 'done', { age: '3d', tier: 'medium' }),
    ],
    section: 'inbox',
    stats: 'checks +14 · rounds 1.3↓ · tripwires 0',
  };
}
