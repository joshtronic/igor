import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  lstatSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { scratchDir } from '../checks/scratch.ts';
import type { RunRequest } from '../src/engine/index.ts';
import { isRecord, parseJson } from '../src/json/index.ts';

const home = join(import.meta.dir, 'build');

const cases = readdirSync(home)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => {
    const row = parseJson(readFileSync(join(home, file), 'utf8'), file);
    assert(isRecord(row));
    const { name, spec, start } = row;
    assert(typeof name === 'string' && /^[a-z]+$/.test(name));
    assert(Array.isArray(spec) && Array.isArray(start));
    return {
      name,
      spec: spec.join(' '),
      start: start.join(' '),
    };
  });

type Task = (typeof cases)[number];

function hasPassed(task: Task, candidate: string, acceptance = true): boolean {
  using cleanup = new DisposableStack();
  const dir = scratchDir(cleanup);
  function copy(file: string): void {
    copyFileSync(join(home, file), join(dir, file));
  }
  const source = `${task.name}.ts`;
  if (candidate === '') {
    writeFileSync(join(dir, source), task.start);
  } else {
    if (
      !lstatSync(candidate, {
        throwIfNoEntry: false,
      })?.isFile()
    ) {
      return false;
    }
    copyFileSync(candidate, join(dir, source));
  }
  copy(`${task.name}.test.ts`);
  if (acceptance) {
    copy(`${task.name}.acceptance.test.ts`);
  }
  const ran = spawnSync(
    process.execPath,
    [
      'test',
    ],
    {
      cwd: dir,
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
  if (ran.error) {
    throw ran.error;
  }
  if (!candidate && ran.status !== 0 && !/\(fail\)/.test(ran.stderr)) {
    assert.fail(ran.stderr);
  }
  return ran.status === 0;
}

export function verify(): {
  reference: number;
  total: number;
  unchanged: number;
} {
  assert(cases.length > 0);
  assert.equal(new Set(cases.map((task) => task.name)).size, cases.length);
  for (const task of cases) {
    assert(hasPassed(task, '', false), task.name);
    assert(!hasPassed(task, ''), task.name);
    assert(hasPassed(task, join(home, `${task.name}.ts`)), task.name);
  }
  return {
    reference: cases.length,
    total: cases.length,
    unchanged: 0,
  };
}

type Engine = {
  run: (request: RunRequest) => Promise<{
    result: string;
    usage?: {
      inputTokens: number;
      outputTokens: number;
    };
  }>;
};

type Attempt = {
  brief: string;
  engine: Engine;
  model: string;
  schema: object;
};

async function attempt(options: Attempt, task: Task): Promise<string> {
  const { brief, engine, model, schema } = options;
  using cleanup = new DisposableStack();
  const cwd = scratchDir(cleanup);
  const file = `${task.name}.ts`;
  const test = `${task.name}.test.ts`;
  writeFileSync(join(cwd, file), task.start);
  copyFileSync(join(home, test), join(cwd, test));
  const start = performance.now();
  const { result, usage } = await engine.run({
    brief,
    cwd,
    schema,
    allowHosts: [],
    context: `Edit ${file}. ${task.spec}`,
    logPath: join(cwd, 'run.jsonl'),
    maxTurns: 200,
    step: 'build',
    timeoutMs: 3_600_000,
  });
  const passed = result === 'success' && hasPassed(task, join(cwd, file));
  const tokens = usage ? usage.inputTokens + usage.outputTokens : null;
  return JSON.stringify({
    model,
    passed,
    result,
    tokens,
    seconds: (performance.now() - start) / 1_000,
    task: task.name,
  });
}

export async function* compare(options: Attempt): AsyncGenerator<string> {
  for (const task of cases) {
    yield await attempt(options, task);
  }
}

if (import.meta.main) {
  console.log(verify());
}
