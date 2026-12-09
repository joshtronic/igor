import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import type { Event } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { outcomes } from '../workflow/index.ts';
import type { Family } from './created.ts';
import { familyOf, startOf } from './created.ts';

export type { Family };

export type Failure = {
  reason: string;
  step: string;
};

export type Pushback = {
  id: number;
  note: string;
  step: string;
};

export type History = {
  abandoned: string | undefined;
  after: number | undefined;
  artifacts: Record<string, unknown>;
  bounced: Failure | undefined;
  failedRun:
    | {
        reason: string;
        step: string;
      }
    | undefined;
  failures: Record<string, number>;
  family: Family | undefined;
  isOnOrigin: boolean;
  lastReason: Failure | undefined;
  open: Pushback[];
  proposed: unknown;
  shelved: string | undefined;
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

function created(h: History, data: Data, w: Workflow): Malformed | undefined {
  if (typeof data.idea !== 'string' || typeof data.title !== 'string') {
    return malformed;
  }
  const family = data.family === undefined ? undefined : familyOf(data.family);
  const step = startOf(data.step, w);
  if ((data.family !== undefined && !family) || step === undefined) {
    return malformed;
  }
  h.title = data.title;
  h.family = family;
  h.step = step;
  return undefined;
}

function bounce(h: History, step: string): Failure {
  const reason = h.lastReason?.step === step ? h.lastReason.reason : undefined;
  return {
    step,
    reason: reason ?? 'no reason given',
  };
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
  h.failures[from] = outcome === 'fail' ? (h.failures[from] ?? 0) + 1 : 0;
  h.bounced = outcome === 'fail' ? bounce(h, from) : undefined;
  h.failedRun = undefined;
  h.step = to;
  return undefined;
}

function ran(h: History, data: Data): Malformed | undefined {
  const { result, step } = data;
  if (typeof step !== 'string' || !isRecord(result)) {
    return malformed;
  }
  if (typeof result.ok !== 'boolean') {
    return malformed;
  }
  const reason =
    typeof result.reason === 'string' ? result.reason : 'no reason';
  h.lastReason = {
    reason,
    step,
  };
  h.failedRun =
    result.ok || typeof result.waitUntil === 'string'
      ? undefined
      : {
          reason,
          step,
        };
  return undefined;
}

function retried(h: History, data: Data): Malformed | undefined {
  if (typeof data.reason !== 'string') {
    return malformed;
  }
  h.failures = {};
  h.failedRun = undefined;
  return undefined;
}

export function stuckReason(h: History): string | null {
  if (h.failedRun?.step === h.step) {
    return `${h.step} run failed: ${h.failedRun.reason}`;
  }
  const twice = Object.entries(h.failures).find(([, n]) => n >= 2);
  return twice ? `${twice[0]} failed twice in a row` : null;
}

function settled(h: History, data: Data, w: Workflow): Malformed | undefined {
  const name = w.steps.find((s) => s.name === data.step)?.artifact;
  if (!name) {
    return malformed;
  }
  const proposal = isRecord(data.artifact) ? data.artifact.spec : undefined;
  const isNew =
    proposal !== undefined
    && JSON.stringify(proposal) !== JSON.stringify(h.artifacts.spec);
  if (name === 'spec' || isNew) {
    h.proposed = isNew ? proposal : undefined;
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
  h.open.push({
    note,
    step,
    id: pushbackId,
  });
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

function abandoned(h: History, data: Data): Malformed | undefined {
  if (typeof data.reason !== 'string') {
    return malformed;
  }
  h.abandoned = data.reason;
  h.isOnOrigin = data.onOrigin === true;
  h.shelved = undefined;
  return undefined;
}

function shelved(h: History, data: Data): Malformed | undefined {
  if (typeof data.reason !== 'string') {
    return malformed;
  }
  h.shelved = data.reason;
  return undefined;
}

function after(h: History, data: Data): Malformed | undefined {
  if (typeof data.after !== 'number') {
    return malformed;
  }
  h.after = data.after;
  return undefined;
}

function resumed(h: History): undefined {
  h.shelved = undefined;
  return undefined;
}

function restored(h: History, data: Data, w: Workflow): Malformed | undefined {
  const { step } = data;
  if (typeof step !== 'string' || !w.steps.some((s) => s.name === step)) {
    return malformed;
  }
  if (step !== h.step) {
    h.failures = {};
    h.bounced = undefined;
    h.failedRun = undefined;
    h.step = step;
  }
  h.abandoned = undefined;
  return undefined;
}

const appliers: Record<string, Apply> = {
  'artifact.settled': settled,
  'item.abandoned': abandoned,
  'item.after': after,
  'item.created': created,
  'item.moved': moved,
  'item.restored': restored,
  'item.resumed': resumed,
  'item.retried': retried,
  'item.shelved': shelved,
  'pushback.opened': opened,
  'pushback.resolved': resolved,
  'run.recorded': ran,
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
    abandoned: undefined,
    after: undefined,
    artifacts: {},
    bounced: undefined,
    failedRun: undefined,
    failures: {},
    family: undefined,
    isOnOrigin: false,
    lastReason: undefined,
    open: [],
    proposed: undefined,
    shelved: undefined,
    step: w.first,
    title: undefined,
  };
  for (const event of events) {
    apply(h, event, w);
  }
  return h;
}
