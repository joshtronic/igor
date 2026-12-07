import type { Line, Span } from './spans.ts';
import { span } from './spans.ts';
import type { Card } from './view.ts';

const hints = {
  abandoned: '⏎ show',
  done: '⏎ show',
  stuck: 'r retry · s stop · ⏎ open session',
  waiting: 'a approve · p push back · s stop · ⏎ open session',
  working: 's stop · ⏎ watch the session',
};

function mark(card: Card, i: number, at: number): Span {
  if (i < at || card.status === 'done') {
    return span('✓', 'green');
  }
  if (i > at) {
    return span('·', 'grey');
  }
  if (card.status === 'abandoned') {
    return span('✕', 'grey');
  }
  return card.status === 'stuck' ? span('✕', 'red') : span('●', 'blue');
}

function track(card: Card): Line {
  const at = card.steps.indexOf(card.step);
  return [
    span(' '),
    ...card.steps.flatMap((name, i) => [
      span(name, i === at ? 'bold' : undefined),
      span(' '),
      mark(card, i, at),
      span(i < card.steps.length - 1 ? '  ' : ''),
    ]),
  ];
}

function facts(card: Card): Line {
  return [
    span(` ${card.project} · ${card.step} · tier ${card.tier} · `),
    span(`+${card.added}`, 'green'),
    span(' '),
    span(`−${card.removed}`, 'red'),
    span(` · ${card.since}`),
  ];
}

export function mainTitle(card: Card | undefined): string {
  return card ? `#${card.id} ${card.title}` : 'Nothing selected';
}

export function mainLines(card: Card | undefined, height: number): Line[] {
  if (!card) {
    return [];
  }
  const top = [
    facts(card),
    [],
    track(card),
    [],
  ];
  const room = Math.max(0, height - top.length - 2);
  const body = card.detail.slice(-room).map((d) => [
    span(` ${d}`),
  ]);
  const gap = Array.from(
    {
      length: room - body.length,
    },
    (): Line => [],
  );
  const hint = [
    span(` ${hints[card.status]}`, 'dim'),
  ];
  return [
    ...top,
    ...body,
    ...gap,
    [],
    hint,
  ];
}
