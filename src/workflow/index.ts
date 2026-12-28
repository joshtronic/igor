import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import change from './change.json';

export const outcomes = [
  'success',
  'fail',
  'approve',
  'pushback',
  'behind',
  'approved',
  'revise',
  'sliced',
  'go',
  'nothing',
  'green',
] as const;

export type Outcome = (typeof outcomes)[number];

const actorTypes = [
  'igor',
  'operator',
  'gates',
  'proof',
  'pr',
  'ship',
  'feature',
  'grade',
  'ready',
] as const;

export type Actor = {
  type: (typeof actorTypes)[number];
};

export type Step = {
  actor: Actor;
  name: string;
  next: Partial<Record<Outcome, string>>;
  artifact?: string;
  formerly?: string[];
};

export type Workflow = {
  first: string;
  name: string;
  steps: Step[];
};

function fail(message: string): never {
  throw new IgorError('workflow', message);
}

function isOutcome(value: string): value is Outcome {
  return outcomes.some((o) => o === value);
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value === '') {
    fail(`${what} must be a non-empty string`);
  }
  return value;
}

function onlyKeys(
  record: Record<string, unknown>,
  keys: string[],
  what: string,
): void {
  const extra = Object.keys(record).filter((k) => !keys.includes(k));
  if (extra.length > 0) {
    fail(`${what} has unknown fields: ${extra.join(', ')}`);
  }
}

function actor(value: unknown, step: string): Actor {
  const what = `step ${step} actor`;
  if (!isRecord(value)) {
    fail(`${what} must be an object with a type`);
  }
  const type = actorTypes.find((t) => t === value.type);
  if (type === undefined) {
    fail(`${what} has unknown type ${JSON.stringify(value.type)}`);
  }
  onlyKeys(
    value,
    [
      'type',
    ],
    what,
  );
  return {
    type,
  };
}

function edges(value: unknown, step: string): Partial<Record<Outcome, string>> {
  if (!isRecord(value)) {
    fail(`step ${step} next must be an object`);
  }
  const next: Partial<Record<Outcome, string>> = {};
  for (const [outcome, target] of Object.entries(value)) {
    if (!isOutcome(outcome)) {
      fail(`step ${step} has unknown outcome ${outcome}`);
    }
    next[outcome] = text(target, `step ${step} next.${outcome}`);
  }
  return next;
}

function formerNames(value: unknown, step: string): string[] {
  if (!Array.isArray(value)) {
    fail(`step ${step} formerly must be a list of names`);
  }
  return value.map((name) => text(name, `step ${step} formerly`));
}

function step(value: unknown): Step {
  if (!isRecord(value)) {
    fail('each step must be an object');
  }
  const name = text(value.name, 'step name');
  const parsed: Step = {
    name,
    actor: actor(value.actor, name),
    next: edges(value.next, name),
  };
  if (value.artifact !== undefined) {
    parsed.artifact = text(value.artifact, `step ${name} artifact`);
  }
  if (value.formerly !== undefined) {
    parsed.formerly = formerNames(value.formerly, name);
  }
  return parsed;
}

export function loadWorkflow(json: unknown): Workflow {
  if (!isRecord(json) || !Array.isArray(json.steps)) {
    fail('expected an object with a steps list');
  }
  const workflow: Workflow = {
    first: text(json.first, 'first'),
    name: text(json.name, 'name'),
    steps: json.steps.map(step),
  };
  const names = new Set<string>();
  for (const entry of workflow.steps) {
    if (names.has(entry.name)) {
      fail(`duplicate step ${entry.name}`);
    }
    names.add(entry.name);
  }
  for (const entry of workflow.steps) {
    const taken = entry.formerly?.find((name) => names.has(name));
    if (taken !== undefined) {
      fail(`step ${entry.name} was formerly ${taken}, which is still a step`);
    }
  }
  if (!names.has(workflow.first)) {
    fail(`first step ${workflow.first} does not exist`);
  }
  for (const entry of workflow.steps) {
    for (const target of Object.values(entry.next)) {
      if (target !== 'done' && !names.has(target)) {
        fail(`step ${entry.name} goes to ${target}, which does not exist`);
      }
    }
  }
  return workflow;
}

export const changeWorkflow: Workflow = loadWorkflow(change);

export function nextStep(
  workflow: Workflow,
  from: string,
  outcome: Outcome,
): string | null {
  const current = workflow.steps.find((s) => s.name === from);
  if (!current) {
    fail(`workflow ${workflow.name} has no step ${from}`);
  }
  return current.next[outcome] ?? null;
}

export function currentName(workflow: Workflow, name: string): string {
  return workflow.steps.find((s) => s.formerly?.includes(name))?.name ?? name;
}

export function isForWorker(actor: Actor | null): boolean {
  return actor !== null && actor.type !== 'operator' && actor.type !== 'ready';
}
