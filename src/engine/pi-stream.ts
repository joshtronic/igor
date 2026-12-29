import { isRecord } from '../json/index.ts';
import type { Outcome, RunResult } from './index.ts';
import type { Note } from './stream.ts';
import { streamEvents } from './stream.ts';

type Parsed = Omit<RunResult, 'log'>;

type Event = Record<string, unknown>;

export const submitTool = 'submit_result';

function messageOf(event: Event): Event {
  return isRecord(event.message) ? event.message : {};
}

function assistantMessages(all: Event[]): Event[] {
  return all
    .filter((e) => e.type === 'message_end')
    .map(messageOf)
    .filter((m) => m.role === 'assistant');
}

function usageOf(all: Event[]): Parsed['usage'] {
  const usages = assistantMessages(all).map((m) =>
    isRecord(m.usage) ? m.usage : {},
  );
  return {
    cost: usages.reduce(
      (sum, u) => sum + (Number(isRecord(u.cost) ? u.cost.total : 0) || 0),
      0,
    ),
    inputTokens: usages.reduce((sum, u) => sum + (Number(u.input) || 0), 0),
    outputTokens: usages.reduce((sum, u) => sum + (Number(u.output) || 0), 0),
    toolErrors: all.filter(
      (e) => e.type === 'tool_execution_end' && e.isError === true,
    ).length,
    turns: all.filter((e) => e.type === 'turn_start').length,
  };
}

function submitted(all: Event[]): Event | undefined {
  return all.findLast(
    (e) =>
      e.type === 'tool_execution_end'
      && e.toolName === submitTool
      && e.isError !== true,
  );
}

function errorOf(all: Event[]): string | undefined {
  const last = assistantMessages(all).at(-1);
  return last?.stopReason === 'error'
    ? String(last.errorMessage ?? '')
    : undefined;
}

function errorOutcome(message: string): Outcome {
  if (/^429\b|rate limit|usage limit|quota/i.test(message)) {
    return 'usage_limit';
  }
  return /^5\d\d\b|overloaded|unavailable/i.test(message)
    ? 'api_unavailable'
    : 'crash';
}

function resetAt(message: string): string | undefined {
  const found = /resets in (?:(\d+)d)? ?(?:(\d+)h)? ?(?:(\d+)m)?/i.exec(
    message,
  );
  const [days = 0, hours = 0, minutes = 0] = (found ?? [])
    .slice(1)
    .map((part) => Number(part ?? 0));
  const ms = ((days * 24 + hours) * 60 + minutes) * 60_000;
  return ms > 0 ? new Date(Date.now() + ms).toISOString() : undefined;
}

export function parsePiStream(
  lines: string[],
  note: Note,
  maxTurns: number,
): Parsed {
  const all = streamEvents(lines, note);
  const usage = usageOf(all);
  const done = submitted(all);
  if (done) {
    const result = isRecord(done.result) ? done.result : {};
    return {
      usage,
      artifact: result.details,
      result: 'success',
    };
  }
  if (all.filter((e) => e.type === 'turn_start').length > maxTurns) {
    return {
      usage,
      reason: `over ${maxTurns} turns`,
      result: 'turn_limit',
    };
  }
  const error = errorOf(all);
  if (error !== undefined) {
    const result = errorOutcome(error);
    const retryAt = result === 'usage_limit' ? resetAt(error) : undefined;
    return {
      result,
      usage,
      reason: error,
      ...(retryAt
        ? {
            retryAt,
          }
        : {}),
    };
  }
  return {
    usage,
    reason: all.some((e) => e.type === 'agent_settled')
      ? `pi finished without calling ${submitTool}`
      : 'pi stopped before it settled',
    result: 'crash',
  };
}
