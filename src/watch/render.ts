import { parseStream, streamEvents } from '../engine/index.ts';
import { isRecord } from '../json/index.ts';

export type Render = {
  isDone: () => boolean;
  line: (line: string) => string[];
};

const width = 80;

function quiet(): undefined {
  return undefined;
}

const argKeys = [
  'file_path',
  'command',
  'pattern',
  'path',
  'url',
  'description',
];

function oneLine(text: string): string {
  const first = text.split('\n')[0] ?? '';
  return first.length > width ? `${first.slice(0, width - 1)}…` : first;
}

function blocksOf(event: Record<string, unknown>): Record<string, unknown>[] {
  const message = isRecord(event.message) ? event.message : {};
  return Array.isArray(message.content) ? message.content.filter(isRecord) : [];
}

function toolLine(block: Record<string, unknown>, cwd: string): string {
  const input = isRecord(block.input) ? block.input : {};
  const arg = argKeys.map((k) => input[k]).find((v) => typeof v === 'string');
  const text = typeof arg === 'string' ? arg : '';
  const shown =
    cwd !== '' && text.startsWith(`${cwd}/`)
      ? text.slice(cwd.length + 1)
      : text;
  return oneLine(`→ ${String(block.name)} ${shown}`.trimEnd());
}

function said(block: Record<string, unknown>, cwd: string): string[] {
  if (block.type === 'tool_use') {
    return [
      toolLine(block, cwd),
    ];
  }
  return block.type === 'text' && typeof block.text === 'string'
    ? block.text.split('\n')
    : [];
}

function errorText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  const parts = Array.isArray(content) ? content.filter(isRecord) : [];
  return parts.map((p) => String(p.text ?? '')).join('\n');
}

function failures(event: Record<string, unknown>): string[] {
  return blocksOf(event)
    .filter((b) => b.type === 'tool_result' && b.is_error === true)
    .map((b) => oneLine(`✗ ${errorText(b.content)}`));
}

function closing(seen: string[]): string {
  const parsed = parseStream(seen, quiet);
  const reason = 'reason' in parsed ? parsed.reason : '';
  return reason
    ? `■ ${parsed.result}: ${oneLine(reason)}`
    : `■ ${parsed.result}`;
}

export function createRender(): Render {
  const seen: string[] = [];
  let cwd = '';
  let isDone = false;
  return {
    isDone: (): boolean => isDone,
    line: (line): string[] => {
      const [event] = streamEvents(
        [
          line,
        ],
        quiet,
      );
      if (!event) {
        return line.trim() === ''
          ? []
          : [
              line,
            ];
      }
      seen.push(line);
      if (event.type === 'system' && event.subtype === 'init') {
        cwd = String(event.cwd ?? '');
      }
      if (event.type === 'system' && event.subtype === 'api_retry') {
        return [
          `… API retry ${event.attempt}/${event.max_retries}`,
        ];
      }
      if (event.type === 'result') {
        isDone = true;
        return [
          closing(seen),
        ];
      }
      if (event.type === 'user') {
        return failures(event);
      }
      return event.type === 'assistant'
        ? blocksOf(event).flatMap((b) => said(b, cwd))
        : [];
    },
  };
}
