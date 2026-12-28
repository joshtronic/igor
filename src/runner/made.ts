import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Engine, RunResult } from '../engine/index.ts';
import { isRecord } from '../json/index.ts';
import type { Role } from '../machine/index.ts';
import { igorVersion, readModels } from '../machine/index.ts';
import type { Store } from '../store/index.ts';
import type { Ctx, Made, RunnerDeps } from './types.ts';

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

function keepRules(
  store: Store,
  projectId: number,
  itemId: number,
  file: string,
): string | undefined {
  if (!existsSync(file)) {
    return undefined;
  }
  const content = readFileSync(file, 'utf8');
  const hash = hashOf(content);
  const last = store
    .events()
    .map((e) => (e.type === 'rules.seen' && isRecord(e.data) ? e.data : {}))
    .findLast((data) => data.project === projectId);
  if (last?.hash !== hash) {
    store.append({
      itemId,
      data: {
        content,
        hash,
        project: projectId,
      },
      type: 'rules.seen',
    });
  }
  return hash;
}

export function modelFor(
  deps: RunnerDeps,
  role: Role,
  fallback?: string,
): {
  model?: string;
} {
  const set =
    deps.configDir === undefined ? undefined : readModels(deps.configDir)[role];
  const model = set ?? fallback;
  return model === undefined
    ? {}
    : {
        model,
      };
}

function madeBy(
  engine: Engine,
  model: string | undefined,
  brief: string,
  cwd: string,
  local?: string,
): Made {
  const rules = join(cwd, 'AGENTS.md');
  return {
    brief: hashOf(brief),
    engine: engine.name,
    igor: igorVersion(),
    model: model ?? engine.model ?? 'default',
    rules: existsSync(rules) ? hashOf(readFileSync(rules, 'utf8')) : 'none',
    ...(local
      ? {
          local,
        }
      : {}),
  };
}

export function withMade(ctx: Ctx, brief: string, cwd: string): Ctx {
  const { cfg, deps, item, project } = ctx;
  const local = cfg.rulesFile
    ? keepRules(deps.store, project.id, item.id, cfg.rulesFile)
    : undefined;
  return {
    ...ctx,
    made: madeBy(deps.engine, modelFor(deps, 'build').model, brief, cwd, local),
  };
}

export function withSpent(ctx: Ctx, started: number, ran: RunResult): Ctx {
  const usage = ran.usage;
  return {
    ...ctx,
    spent: {
      seconds: Math.round((Date.now() - started) / 1_000),
      tokens: usage ? usage.inputTokens + usage.outputTokens : 0,
      toolErrors: usage?.toolErrors ?? 0,
      turns: usage?.turns ?? 0,
    },
  };
}
