export type Actor = 'operator' | 'gates' | 'proof' | 'ship' | { role: string };

export type Outcome = 'success' | 'fail' | 'approve' | 'pushback';

export type Step = {
  name: string;
  actor: Actor;
  artifact?: string;
  next: Partial<Record<Outcome, string>>;
};

export type Workflow = { name: string; first: string; steps: Step[] };

const outcomes: readonly Outcome[] = ['success', 'fail', 'approve', 'pushback'];

const plainActors = ['operator', 'gates', 'proof', 'ship'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isOutcome = (v: string): v is Outcome =>
  (outcomes as readonly string[]).includes(v);

function text(v: unknown, what: string): string {
  if (typeof v !== 'string' || v === '') {
    throw new Error(`workflow: ${what} must be a non-empty string`);
  }
  return v;
}

function actor(v: unknown, step: string): Actor {
  const plain = plainActors.find((a) => a === v);
  if (plain) {
    return plain;
  }
  if (isRecord(v) && Object.keys(v).length === 1) {
    return { role: text(v.role, `step ${step} actor role`) };
  }
  throw new Error(
    `workflow: step ${step} has an unknown actor ${JSON.stringify(v)}`,
  );
}

function edges(v: unknown, step: string): Partial<Record<Outcome, string>> {
  if (!isRecord(v)) {
    throw new Error(`workflow: step ${step} next must be an object`);
  }
  const next: Partial<Record<Outcome, string>> = {};
  for (const [outcome, target] of Object.entries(v)) {
    if (!isOutcome(outcome)) {
      throw new Error(`workflow: step ${step} has unknown outcome ${outcome}`);
    }
    next[outcome] = text(target, `step ${step} next.${outcome}`);
  }
  return next;
}

function step(v: unknown): Step {
  if (!isRecord(v)) {
    throw new Error('workflow: each step must be an object');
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
    throw new Error('workflow: expected an object with a steps list');
  }
  const workflow: Workflow = {
    name: text(json.name, 'name'),
    first: text(json.first, 'first'),
    steps: json.steps.map(step),
  };

  const names = new Set<string>();
  for (const s of workflow.steps) {
    if (names.has(s.name)) {
      throw new Error(`workflow: duplicate step ${s.name}`);
    }
    names.add(s.name);
  }
  if (!names.has(workflow.first)) {
    throw new Error(`workflow: first step ${workflow.first} does not exist`);
  }
  for (const s of workflow.steps) {
    for (const target of Object.values(s.next)) {
      if (target !== 'done' && !names.has(target)) {
        throw new Error(
          `workflow: step ${s.name} goes to ${target}, which does not exist`,
        );
      }
    }
  }
  return workflow;
}

export function nextStep(
  w: Workflow,
  from: string,
  outcome: Outcome,
): string | null {
  const step = w.steps.find((s) => s.name === from);
  if (!step) {
    throw new Error(`workflow ${w.name} has no step ${from}`);
  }
  return step.next[outcome] ?? null;
}
