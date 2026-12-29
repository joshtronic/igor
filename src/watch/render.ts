import { parseStream, streamEvents } from '../engine/index.ts';
import { isRecord } from '../json/index.ts';
import type { Render } from './lines.ts';
import {
  blockLines,
  closingLine,
  errorText,
  oneLine,
  plain,
  quiet,
  streamRender,
} from './lines.ts';
import { createPiRender } from './pi-render.ts';

export type { Render };

type Event = Record<string, unknown>;

const tool = {
  input: 'input',
  type: 'tool_use',
};

function blocksOf(event: Event): Event[] {
  const message = isRecord(event.message) ? event.message : {};
  return Array.isArray(message.content) ? message.content.filter(isRecord) : [];
}

function failures(event: Event): string[] {
  return blocksOf(event)
    .filter((b) => b.type === 'tool_result' && b.is_error === true)
    .map((b) => oneLine(`✗ ${errorText(b.content)}`));
}

function createClaudeRender(): Render {
  let cwd = '';
  return streamRender({
    closing: (seen): string => {
      const parsed = parseStream(seen, quiet);
      return closingLine(
        parsed.result,
        'reason' in parsed ? parsed.reason : '',
      );
    },
    isEnd: (event): boolean => event.type === 'result',
    lines: (event): string[] => {
      if (event.type === 'system' && event.subtype === 'init') {
        cwd = String(event.cwd ?? '');
      }
      if (event.type === 'system' && event.subtype === 'api_retry') {
        return [
          `… API retry ${event.attempt}/${event.max_retries}`,
        ];
      }
      if (event.type === 'user') {
        return failures(event);
      }
      return event.type === 'assistant'
        ? blocksOf(event).flatMap((b) => blockLines(b, cwd, tool))
        : [];
    },
  });
}

const piFirst = new Set([
  'session',
  'agent_start',
]);

export function createRender(): Render {
  let chosen: Render | undefined;
  return {
    isDone: (): boolean => chosen?.isDone() ?? false,
    line: (line): string[] => {
      if (!chosen) {
        const [event] = streamEvents(
          [
            line,
          ],
          quiet,
        );
        if (!event) {
          return plain(line);
        }
        chosen = piFirst.has(String(event.type))
          ? createPiRender()
          : createClaudeRender();
      }
      return chosen.line(line);
    },
  };
}
