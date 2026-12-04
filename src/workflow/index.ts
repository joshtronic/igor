import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';
import change from './change.json';

export const outcomes = [
  'success',
  'fail',
  'approve',
  'pushback',
] as const;

export type Outcome = (typeof outcomes)[number];

const actorTypes = [
  'role',
  'operator',
  'gates',
  'proof',
  'ship',
] as const;

export type Actor =
  | {
      role: string;
      type: 'role';
    }
  | {
      type: Exclude<(typeof actorTypes)[number], 'role'>;
    };

export type Step = {
  actor: Actor;
  name: string;
  next: Partial<Record<Outcome, string>>;
  artifact?: string;
};

export type Workflow = {
  first: string;
  name: string;
  steps: Step[];
};

function fail(message: string): never {
  throw new IgorError('workflow', message);
}

function isOutcome(v: string): v is Outcome {
  return outcomes.some((o) => o === v);
}

function text(v: unknown, what: string): string {
  if (typeof v !== 'string' || v === '') {
    fail(`${what} must be a non-empty string`);
  }
  return v;
}

function onlyKeys(
  v: Record<string, unknown>,
  keys: string[],
  what: string,
): void {
  const extra = Object.keys(v).filter((k) => !keys.includes(k));
  if (extra.length > 0) {
    fail(`${what} has unknown fields: ${extra.join(', ')}`);
  }
}

function actor(v: unknown, step: string): Actor {
  const what = `step ${step} actor`;
  if (!isRecord(v)) {
    fail(`${what} must be an object with a type`);
  }
  const type = actorTypes.find((t) => t === v.type);
  if (type === undefined) {
    fail(`${what} has unknown type ${JSON.stringify(v.type)}`);
  }
  if (type === 'role') {
    onlyKeys(
      v,
      [
        'type',
        'role',
      ],
      what,
    );
    return {
      type,
      role: text(v.role, `${what} role`),
    };
  }
  onlyKeys(
    v,
    [
      'type',
    ],
    what,
  );
  return {
    type,
  };
}

function edges(v: unknown, step: string): Partial<Record<Outcome, string>> {
  if (!isRecord(v)) {
    fail(`step ${step} next must be an object`);
  }
  const next: Partial<Record<Outcome, string>> = {};
  for (const [outcome, target] of Object.entries(v)) {
    if (!isOutcome(outcome)) {
      fail(`step ${step} has unknown outcome ${outcome}`);
    }
    next[outcome] = text(target, `step ${step} next.${outcome}`);
  }
  return next;
}

function step(v: unknown): Step {
  if (!isRecord(v)) {
    fail('each step must be an object');
  }
  const name = text(v.name, 'step name');
  const parsed: Step = {
    name,
    actor: actor(v.actor, name),
    next: edges(v.next, name),
  };
  if (v.artifact !== undefined) {
    parsed.artifact = text(v.artifact, `step ${name} artifact`);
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
  for (const s of workflow.steps) {
    if (names.has(s.name)) {
      fail(`duplicate step ${s.name}`);
    }
    names.add(s.name);
  }
  if (!names.has(workflow.first)) {
    fail(`first step ${workflow.first} does not exist`);
  }
  for (const s of workflow.steps) {
    for (const target of Object.values(s.next)) {
      if (target !== 'done' && !names.has(target)) {
        fail(`step ${s.name} goes to ${target}, which does not exist`);
      }
    }
  }
  return workflow;
}

export const changeWorkflow: Workflow = loadWorkflow(change);

export function nextStep(
  w: Workflow,
  from: string,
  outcome: Outcome,
): string | null {
  const current = w.steps.find((s) => s.name === from);
  if (!current) {
    fail(`workflow ${w.name} has no step ${from}`);
  }
  return current.next[outcome] ?? null;
}
