import type { Line } from './spans.ts';
import { span } from './spans.ts';
import type { View } from './view.ts';

function isQuestion(view: View): boolean {
  return [
    'stop',
    'delete',
    'restore',
  ].includes(view.prompt?.stage ?? '');
}

export function footer(view: View, keys: string): Line {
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
