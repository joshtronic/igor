import type { Line, Span } from './spans.ts';
import { pinned, span, spread } from './spans.ts';
import type { Card } from './view.ts';

const spinner = [
  '⠋',
  '⠙',
  '⠹',
  '⠸',
  '⠼',
  '⠴',
  '⠦',
  '⠧',
  '⠇',
  '⠏',
];

function icon(card: Card, frame: number): Span {
  if (card.status === 'working') {
    return span(spinner[frame % spinner.length] ?? '⠋', 'blue');
  }
  const icons = {
    abandoned: span('✗', 'grey'),
    checking: span('◷', 'yellow'),
    done: span('✓', 'green'),
    queued: span('·', 'grey'),
    ready: span('▸', 'green'),
    shelved: span('‖', 'grey'),
    stuck: span('✗', 'red'),
    waiting: span('◆', 'yellow'),
  };
  return icons[card.status];
}

export function squares(card: Card): Span[] {
  const at = card.steps.indexOf(card.step);
  return card.steps.map((_, i) => {
    if (i < at || card.status === 'done') {
      return span('■', 'green', '■');
    }
    if (i > at) {
      return span('■', 'grey', '□');
    }
    if (card.status === 'abandoned') {
      return span('■', 'grey', '✕');
    }
    return card.status === 'stuck'
      ? span('■', 'red', '✕')
      : span('■', 'blue', '▣');
  });
}

type BoardCard = {
  frame: number;
  isNoted: boolean;
  isSelected: boolean;
  projectWidth: number;
  width: number;
};

export function boardCard(card: Card, options: BoardCard): Line[] {
  const { frame, isNoted, isSelected, projectWidth, width } = options;
  const bar = isSelected ? span('▌', 'accent') : span(' ');
  const project =
    projectWidth === 0
      ? []
      : [
          span(`${card.project.slice(0, projectWidth).padEnd(projectWidth)} `),
        ];
  const head = [
    icon(card, frame),
    span(' '),
    span(`#${card.id}`.padEnd(5), isSelected ? 'bold' : undefined),
    ...project,
    span(card.step, 'dim'),
  ];
  const text = isNoted
    ? span(`  ${card.note}`, 'dim')
    : span(`  ${card.title}`);
  return [
    [
      bar,
      ...pinned(
        head,
        [
          span(`${card.since} `, 'dim'),
        ],
        width - 1,
      ),
    ],
    [
      bar,
      ...pinned(
        [
          text,
        ],
        [],
        width - 1,
      ),
    ],
  ];
}

export function cardLines(
  card: Card,
  isSelected: boolean,
  frame: number,
  width: number,
): Line[] {
  const bar = isSelected ? span('▌', 'accent') : span(' ');
  const inner = width - 1;
  const id = span(`#${card.id}`.padEnd(4), isSelected ? 'bold' : undefined);
  const rows: [
    Line,
    Line,
  ][] = [
    [
      [
        icon(card, frame),
        span(' '),
        id,
        span(card.project),
      ],
      [
        span(card.since, 'dim'),
      ],
    ],
    [
      [
        span('  '),
        ...squares(card),
        span(` ${card.step}`),
      ],
      [
        span(card.tier, 'dim'),
      ],
    ],
    [
      [
        span(`  ${card.note}`, 'dim'),
      ],
      [],
    ],
  ];
  return rows.map(([left, right]) => [
    bar,
    ...spread(left, right, inner),
  ]);
}
