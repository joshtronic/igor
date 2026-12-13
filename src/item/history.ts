import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import type { Event } from '../store/index.ts';
import type { Workflow } from '../workflow/index.ts';
import { outcomes } from '../workflow/index.ts';
import type { Family } from './created.ts';
import { familyOf, startOf } from './created.ts';
import { renamed } from './renamed.ts';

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

type Apply = (history: History, data: Data, workflow: Workflow) => Problem;

export function fail(message: string): never {
  throw new IgorError('item', message);
}

function created(history: History, data: Data, workflow: Workflow): Problem {
  if (typeof data.idea !== 'string' || typeof data.title !== 'string') {
    return malformed;
  }
  const family = data.family === undefined ? undefined : familyOf(data.family);
  const step = startOf(data.step, workflow);
  if ((data.family !== undefined && !family) || step === undefined) {
    return malformed;
  }
  history.title = data.title;
  history.family = family;
  history.step = step;
  return undefined;
}

function bounce(history: History, step: string): Failure {
  const reason =
    history.lastReason?.step === step ? history.lastReason.reason : undefined;
  return {
    step,
    reason: reason ?? 'no reason given',
  };
}

function moved(history: History, data: Data): Problem {
  const { from, outcome, to } = data;
  const isOutcome = outcomes.some((o) => o === outcome);
  if (typeof from !== 'string' || typeof to !== 'string' || !isOutcome) {
    return malformed;
  }
  if (from !== history.step) {
    return `moved from ${from}, but it was at ${history.step}`;
  }
  history.failures[from] =
    outcome === 'fail' ? (history.failures[from] ?? 0) + 1 : 0;
  history.bounced = outcome === 'fail' ? bounce(history, from) : undefined;
  history.failedRun = undefined;
  history.step = to;
  return undefined;
}

function ran(history: History, data: Data): Malformed | undefined {
  const { result, step } = data;
  if (typeof step !== 'string' || !isRecord(result)) {
    return malformed;
  }
  if (typeof result.ok !== 'boolean') {
    return malformed;
  }
  const reason =
    typeof result.reason === 'string' ? result.reason : 'no reason';
  history.lastReason = {
    reason,
    step,
  };
  history.failedRun =
    result.ok || typeof result.waitUntil === 'string'
      ? undefined
      : {
          reason,
          step,
        };
  return undefined;
}

function retried(history: History, data: Data): Malformed | undefined {
  if (typeof data.reason !== 'string') {
    return malformed;
  }
  history.failures = {};
  history.failedRun = undefined;
  return undefined;
}

export function stuckReason(
  history: History,
  isOperators: boolean,
): string | null {
  if (!isOperators && history.failedRun?.step === history.step) {
    return `${history.step} run failed: ${history.failedRun.reason}`;
  }
  const twice = Object.entries(history.failures).find(([, n]) => n >= 2);
  return twice ? `${twice[0]} failed twice in a row` : null;
}

function settled(history: History, data: Data, workflow: Workflow): Problem {
  const name = workflow.steps.find((s) => s.name === data.step)?.artifact;
  if (!name) {
    return malformed;
  }
  const proposal = isRecord(data.artifact) ? data.artifact.spec : undefined;
  const isNew =
    proposal !== undefined
    && JSON.stringify(proposal) !== JSON.stringify(history.artifacts.spec);
  if (name === 'spec' || isNew) {
    history.proposed = isNew ? proposal : undefined;
  }
  history.artifacts[name] = data.artifact;
  return undefined;
}

function opened(history: History, data: Data): Malformed | undefined {
  const { note, pushbackId, step } = data;
  const isText = typeof note === 'string' && typeof step === 'string';
  if (typeof pushbackId !== 'number' || !isText) {
    return malformed;
  }
  history.open.push({
    note,
    step,
    id: pushbackId,
  });
  return undefined;
}

function resolved(history: History, data: Data): Problem {
  const id = data.pushbackId;
  if (typeof id !== 'number') {
    return malformed;
  }
  if (!history.open.some((p) => p.id === id)) {
    return `resolves pushback #${id}, not open`;
  }
  history.open = history.open.filter((p) => p.id !== id);
  return undefined;
}

function abandoned(history: History, data: Data): Malformed | undefined {
  if (typeof data.reason !== 'string') {
    return malformed;
  }
  history.abandoned = data.reason;
  history.isOnOrigin = data.onOrigin === true;
  history.shelved = undefined;
  return undefined;
}

function shelved(history: History, data: Data): Malformed | undefined {
  if (typeof data.reason !== 'string') {
    return malformed;
  }
  history.shelved = data.reason;
  return undefined;
}

function after(history: History, data: Data): Malformed | undefined {
  if (typeof data.after !== 'number') {
    return malformed;
  }
  history.after = data.after;
  return undefined;
}

function resumed(history: History): undefined {
  history.shelved = undefined;
  return undefined;
}

function restored(history: History, data: Data, workflow: Workflow): Problem {
  const { step } = data;
  if (
    typeof step !== 'string'
    || !workflow.steps.some((s) => s.name === step)
  ) {
    return malformed;
  }
  if (step !== history.step) {
    history.failures = {};
    history.bounced = undefined;
    history.failedRun = undefined;
    history.step = step;
  }
  history.abandoned = undefined;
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

function apply(history: History, event: Event, workflow: Workflow): void {
  const applier = appliers[event.type];
  if (!applier) {
    return;
  }
  const problem = isRecord(event.data)
    ? applier(history, renamed(event.data, workflow), workflow)
    : malformed;
  if (problem === malformed) {
    fail(`item #${event.itemId} has a malformed ${event.type} event`);
  }
  if (problem) {
    fail(`item #${event.itemId} ${problem}`);
  }
}

export function replay(events: Event[], workflow: Workflow): History {
  const history: History = {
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
    step: workflow.first,
    title: undefined,
  };
  for (const event of events) {
    apply(history, event, workflow);
  }
  return history;
}
