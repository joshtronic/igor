import { streamEvents } from '../engine/index.ts';
import { isRecord } from '../json/index.ts';

export type Render = {
  isDone: () => boolean;
  line: (line: string) => string[];
};

const width = 80;

const argKeys = [
  'file_path',
  'command',
  'pattern',
  'path',
  'url',
  'description',
];

export function quiet(): undefined {
  return undefined;
}

export function plain(line: string): string[] {
  return line.trim() === ''
    ? []
    : [
        line,
      ];
}

export function oneLine(text: string): string {
  const first = text.split('\n')[0] ?? '';
  return first.length > width ? `${first.slice(0, width - 1)}…` : first;
}

export function toolLine(name: unknown, input: unknown, cwd: string): string {
  const args = isRecord(input) ? input : {};
  const arg = argKeys.map((k) => args[k]).find((v) => typeof v === 'string');
  const text = typeof arg === 'string' ? arg : '';
  const shown =
    cwd !== '' && text.startsWith(`${cwd}/`)
      ? text.slice(cwd.length + 1)
      : text;
  return oneLine(`→ ${String(name)} ${shown}`.trimEnd());
}

export function errorText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  const parts = Array.isArray(content) ? content.filter(isRecord) : [];
  return parts.map((p) => String(p.text ?? '')).join('\n');
}

export function closingLine(result: string, reason?: string): string {
  return reason ? `■ ${result}: ${oneLine(reason)}` : `■ ${result}`;
}

type Event = Record<string, unknown>;

export type Stream = {
  closing: (seen: string[]) => string;
  isEnd: (event: Event) => boolean;
  lines: (event: Event) => string[];
};

export function streamRender(stream: Stream): Render {
  const seen: string[] = [];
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
        return plain(line);
      }
      seen.push(line);
      if (!stream.isEnd(event)) {
        return stream.lines(event);
      }
      isDone = true;
      return [
        stream.closing(seen),
      ];
    },
  };
}

export type Tool = {
  input: string;
  type: string;
};

export function blockLines(block: Event, cwd: string, tool: Tool): string[] {
  if (block.type === tool.type) {
    return [
      toolLine(block.name, block[tool.input], cwd),
    ];
  }
  return block.type === 'text' && typeof block.text === 'string'
    ? block.text.split('\n')
    : [];
}
