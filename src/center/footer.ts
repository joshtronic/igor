import type { Line } from './spans.ts';
import { pinned, span } from './spans.ts';
import type { View } from './view.ts';

function isQuestion(view: View): boolean {
  return [
    'stop',
    'delete',
    'restore',
  ].includes(view.prompt?.stage ?? '');
}

function worker(view: View): Line {
  if (view.isWorkerUp === undefined) {
    return [];
  }
  return [
    view.isWorkerUp ? span('worker up ', 'green') : span('worker down ', 'red'),
  ];
}

function left(view: View, keys: string): Line {
  if (view.prompt) {
    return [
      span(
        isQuestion(view)
          ? ` ${view.prompt.label} ${view.prompt.text}`
          : ` ${view.prompt.label}: ${view.prompt.text}`,
      ),
    ];
  }
  return [
    span(` ${view.message ?? keys}`, view.message ? 'yellow' : 'dim'),
  ];
}

export function footer(view: View, keys: string, width: number): Line {
  return pinned(left(view, keys), worker(view), width);
}
