import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import type { Event } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { outcomes } from '../workflow/index.ts';

export type Pushback = { id: number; note: string; step: string };

export type History = {
  artifacts: Record<string, unknown>;
  open: Pushback[];
  step: string;
  title: string | undefined;
};

type Data = Record<string, unknown>;

const malformed: unique symbol = Symbol('malformed');

type Malformed = typeof malformed;

type Problem = Malformed | string | undefined;

type Apply = (h: History, data: Data, w: Workflow) => Problem;

export function fail(message: string): never {
  throw new IgorError('item', message);
}

function created(h: History, data: Data): Malformed | undefined {
  if (typeof data.idea !== 'string' || typeof data.title !== 'string') {
    return malformed;
  }
  h.title = data.title;
  return undefined;
}

function moved(h: History, data: Data): Problem {
  const { from, outcome, to } = data;
  const isOutcome = outcomes.some((o) => o === outcome);
  if (typeof from !== 'string' || typeof to !== 'string' || !isOutcome) {
    return malformed;
  }
  if (from !== h.step) {
    return `moved from ${from}, but it was at ${h.step}`;
  }
  h.step = to;
  return undefined;
}

function settled(h: History, data: Data, w: Workflow): Malformed | undefined {
  const name = w.steps.find((s) => s.name === data.step)?.artifact;
  if (!name) {
    return malformed;
  }
  h.artifacts[name] = data.artifact;
  return undefined;
}

function opened(h: History, data: Data): Malformed | undefined {
  const { note, pushbackId, step } = data;
  const isText = typeof note === 'string' && typeof step === 'string';
  if (typeof pushbackId !== 'number' || !isText) {
    return malformed;
  }
  h.open.push({ note, step, id: pushbackId });
  return undefined;
}

function resolved(h: History, data: Data): Problem {
  const id = data.pushbackId;
  if (typeof id !== 'number') {
    return malformed;
  }
  if (!h.open.some((p) => p.id === id)) {
    return `resolves pushback #${id}, not open`;
  }
  h.open = h.open.filter((p) => p.id !== id);
  return undefined;
}

const appliers: Record<string, Apply> = {
  'artifact.settled': settled,
  'item.created': created,
  'item.moved': moved,
  'pushback.opened': opened,
  'pushback.resolved': resolved,
};

function apply(h: History, event: Event, w: Workflow): void {
  const applier = appliers[event.type];
  if (!applier) {
    return;
  }
  const problem = isRecord(event.data) ? applier(h, event.data, w) : malformed;
  if (problem === malformed) {
    fail(`item #${event.itemId} has a malformed ${event.type} event`);
  }
  if (problem) {
    fail(`item #${event.itemId} ${problem}`);
  }
}

export function replay(events: Event[], w: Workflow): History {
  const h: History = {
    artifacts: {},
    open: [],
    step: w.first,
    title: undefined,
  };
  for (const event of events) {
    apply(h, event, w);
  }
  return h;
}
