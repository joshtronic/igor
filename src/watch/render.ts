import { parsePiStream } from '../engine/index.ts';
import { isRecord } from '../json/index.ts';
import type { Render } from './lines.ts';

export type { Render };

import {
  blockLines,
  closingLine,
  errorText,
  oneLine,
  quiet,
  streamRender,
} from './lines.ts';

type Event = Record<string, unknown>;

const tool = {
  input: 'arguments',
  type: 'toolCall',
};

function said(event: Event, cwd: string): string[] {
  const message = isRecord(event.message) ? event.message : {};
  const isSaid = event.type === 'message_end' && message.role === 'assistant';
  if (!isSaid || !Array.isArray(message.content)) {
    return [];
  }
  return message.content
    .filter(isRecord)
    .flatMap((block) => blockLines(block, cwd, tool));
}

function failed(event: Event): string[] {
  const result = isRecord(event.result) ? event.result : {};
  return event.isError === true
    ? [
        oneLine(`✗ ${errorText(result.content)}`),
      ]
    : [];
}

export function createRender(): Render {
  let cwd = '';
  return streamRender({
    closing: (seen): string => {
      const parsed = parsePiStream(seen, quiet, Number.MAX_SAFE_INTEGER);
      return closingLine(parsed.result, parsed.reason);
    },
    isEnd: (event): boolean => event.type === 'agent_settled',
    lines: (event): string[] => {
      if (event.type === 'session') {
        cwd = String(event.cwd ?? '');
      }
      if (event.type === 'auto_retry_start') {
        return [
          `… retry ${event.attempt}/${event.maxAttempts}`,
        ];
      }
      return event.type === 'tool_execution_end'
        ? failed(event)
        : said(event, cwd);
    },
  });
}
