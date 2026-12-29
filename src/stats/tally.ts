import { isRecord } from '../json/index.ts';
import type { Event } from '../store/index.ts';

export type Tally = {
  abandoned: number[];
  backs: Record<string, number>;
  costs: Record<string, number>;
  merged: number[];
  models: Record<string, ModelTally>;
  notes: string[];
  started: number[];
  stops: Record<string, number>;
  waits: Wait[];
};

export type ModelTally = {
  runs: number;
  succeeded: number;
  tokens: number;
  turns: number;
};

export type Wait = {
  from: string;
  itemId: number;
  seconds: number;
};

function dataOf(event: Event): Record<string, unknown> {
  return isRecord(event.data) ? event.data : {};
}

function numberOf(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

function modelOf(data: Record<string, unknown>): string {
  const made = isRecord(data.made) ? data.made : {};
  const engine = String(made.engine ?? 'unknown');
  return `${engine}/${String(made.model ?? 'default')}`;
}

export const stopKinds = [
  'usage_limit',
  'auth_failed',
  'model_unavailable',
  'api_unavailable',
];

function providerOf(data: Record<string, unknown>): string {
  const made = isRecord(data.made) ? data.made : {};
  return typeof made.model === 'string'
    ? (made.model.split('/')[0] ?? made.model)
    : 'default model';
}

function countCost(tally: Tally, data: Record<string, unknown>): void {
  const spent = isRecord(data.spent) ? data.spent : {};
  const cost = numberOf(spent.cost);
  if (cost > 0) {
    const provider = providerOf(data);
    tally.costs[provider] = (tally.costs[provider] ?? 0) + cost;
  }
}

function countRun(tally: Tally, data: Record<string, unknown>): void {
  countCost(tally, data);
  const result = isRecord(data.result) ? data.result : {};
  const outcome = String(result.outcome);
  if (stopKinds.includes(outcome)) {
    tally.stops[outcome] = (tally.stops[outcome] ?? 0) + 1;
  }
  if (data.step !== 'build') {
    return;
  }
  const spent = isRecord(data.spent) ? data.spent : {};
  const key = modelOf(data);
  const seen = tally.models[key] ?? {
    runs: 0,
    succeeded: 0,
    tokens: 0,
    turns: 0,
  };
  tally.models[key] = {
    runs: seen.runs + 1,
    succeeded: seen.succeeded + (result.outcome === 'success' ? 1 : 0),
    tokens: seen.tokens + numberOf(spent.tokens),
    turns: seen.turns + numberOf(spent.turns),
  };
}

function countMove(tally: Tally, event: Event): void {
  const data = dataOf(event);
  const back = isRecord(data.back) ? data.back : undefined;
  if (back) {
    const by = String(back.by ?? 'unknown');
    tally.backs[by] = (tally.backs[by] ?? 0) + 1;
  }
  if (typeof data.waited === 'number') {
    tally.waits.push({
      from: String(data.from),
      itemId: event.itemId,
      seconds: data.waited,
    });
  }
  if (data.to === 'done') {
    tally.merged.push(event.itemId);
  }
}

function countNote(tally: Tally, event: Event): void {
  const data = dataOf(event);
  const note = String(data.note ?? '').replace(/\s+/g, ' ');
  const short = note.length > 70 ? `${note.slice(0, 69)}…` : note;
  tally.notes.push(`#${event.itemId} ${String(data.step)}: ${short}`);
}

export function tallyOf(events: Event[]): Tally {
  const tally: Tally = {
    abandoned: [],
    backs: {},
    costs: {},
    merged: [],
    models: {},
    notes: [],
    started: [],
    stops: {},
    waits: [],
  };
  for (const event of events) {
    if (event.type === 'item.created') {
      tally.started.push(event.itemId);
    } else if (event.type === 'item.abandoned') {
      tally.abandoned.push(event.itemId);
    } else if (event.type === 'item.moved') {
      countMove(tally, event);
    } else if (event.type === 'run.recorded') {
      countRun(tally, dataOf(event));
    } else if (event.type === 'pushback.opened') {
      countNote(tally, event);
    }
  }
  return tally;
}

export function isSentBack(events: Event[], itemId: number): boolean {
  return events.some(
    (e) =>
      e.itemId === itemId
      && e.type === 'item.moved'
      && isRecord(e.data)
      && isRecord(e.data.back),
  );
}

export function builtBy(events: Event[], itemId: number): string | undefined {
  const last = events
    .filter((e) => e.itemId === itemId && e.type === 'run.recorded')
    .map(dataOf)
    .findLast((data) => data.step === 'build');
  return last ? modelOf(last) : undefined;
}

export function spentOn(
  events: Event[],
  itemId: number,
): {
  builds: number;
  seconds: number;
  tokens: number;
} {
  const runs = events
    .filter((e) => e.itemId === itemId && e.type === 'run.recorded')
    .map(dataOf);
  return {
    builds: runs.filter((r) => r.step === 'build').length,
    seconds: runs.reduce(
      (sum, r) => sum + numberOf(isRecord(r.spent) ? r.spent.seconds : 0),
      0,
    ),
    tokens: runs.reduce(
      (sum, r) => sum + numberOf(isRecord(r.spent) ? r.spent.tokens : 0),
      0,
    ),
  };
}
