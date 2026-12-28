import { isRecord, parseJson } from '../json/index.ts';
import type { RunResult } from './index.ts';

type Parsed = Omit<RunResult, 'log'>;

export type Note = (note: string) => void;

export function streamEvents(
  lines: string[],
  note: Note,
): Record<string, unknown>[] {
  return lines.flatMap((line, i) => {
    if (line.trim() === '') {
      return [];
    }
    try {
      const parsed = parseJson(line, 'a stream line');
      return isRecord(parsed)
        ? [
            parsed,
          ]
        : [];
    } catch (error) {
      note(`igor: stream line ${i + 1} is not JSON: ${headline(error)}`);
      return [];
    }
  });
}

function headline(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toolErrorsOf(all: Record<string, unknown>[]): number {
  return all
    .filter((e) => e.type === 'user' && isRecord(e.message))
    .flatMap((e) => {
      const content = isRecord(e.message) ? e.message.content : undefined;
      return Array.isArray(content) ? content : [];
    })
    .filter((c) => isRecord(c) && c.type === 'tool_result' && c.is_error)
    .length;
}

function usageOf(
  result: Record<string, unknown>,
  all: Record<string, unknown>[],
): Parsed['usage'] {
  const usage = isRecord(result.usage) ? result.usage : {};
  return {
    inputTokens: Number(usage.input_tokens) || 0,
    outputTokens: Number(usage.output_tokens) || 0,
    toolErrors: toolErrorsOf(all),
    turns: Number(result.num_turns) || 0,
  };
}

function resetOf(all: Record<string, unknown>[]): string | undefined {
  const limit = all
    .filter((e) => e.type === 'rate_limit_event')
    .map((e) => (isRecord(e.rate_limit_info) ? e.rate_limit_info : {}))
    .find((info) => info.status === 'rejected');
  return limit
    ? new Date(Number(limit.resetsAt) * 1_000).toISOString()
    : undefined;
}

export function parseStream(lines: string[], note: Note): Parsed {
  const all = streamEvents(lines, note);
  const result = all.findLast((e) => e.type === 'result');
  if (!result) {
    return {
      reason: 'no result event',
      result: 'crash',
    };
  }
  const usage = usageOf(result, all);
  const reason = text(result.result);
  const retryAt = resetOf(all);
  if (retryAt) {
    return {
      reason,
      retryAt,
      usage,
      result: 'usage_limit',
    };
  }
  if (result.terminal_reason === 'max_turns') {
    const errors = Array.isArray(result.errors) ? result.errors : [];
    return {
      usage,
      reason: errors.map(text).join('; '),
      result: 'turn_limit',
    };
  }
  if (result.terminal_reason === 'api_error') {
    return {
      reason,
      usage,
      result: 'api_unavailable',
    };
  }
  if (result.is_error === true) {
    return {
      reason,
      usage,
      result: 'crash',
    };
  }
  return {
    usage,
    artifact: result.structured_output ?? result.result,
    result: 'success',
  };
}
