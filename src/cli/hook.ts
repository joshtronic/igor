import { relative, resolve, sep } from 'node:path';
import { runFast } from '../gates/index.ts';
import { changedLines, isRuleFile, rulesRefusal } from '../git/index.ts';
import { itemState } from '../item/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { readConfig } from '../project/index.ts';
import { cutSlice, spotsOf } from '../runner/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Ctx } from './ctx.ts';

const warnAt = 300;

const refuseAt = 400;

const cutLine = 'igor cut "<title>" "<summary>"';

const cutCommand =
  /^\s*igor\s+cut\s+(?:"([^"]*)"|'([^']*)')\s+(?:"([^"]*)"|'([^']*)')\s*$/;

type Input = {
  command: string;
  cwd: string;
  path: string;
};

function inputOf(text: string): Input {
  const parsed = parseJson(text, 'hook input');
  const tool =
    isRecord(parsed) && isRecord(parsed.tool_input) ? parsed.tool_input : {};
  return {
    command: typeof tool.command === 'string' ? tool.command : '',
    cwd: isRecord(parsed) && typeof parsed.cwd === 'string' ? parsed.cwd : '',
    path: [
      tool.file_path,
      tool.path,
    ]
      .filter((p) => typeof p === 'string')
      .join(''),
  };
}

function isGrouped(ctx: Ctx): boolean {
  return ctx.args.includes('--group');
}

function edit(ctx: Ctx, input: Input): number {
  if (isRuleFile(input.path)) {
    ctx.io.err(
      rulesRefusal([
        input.path,
      ]),
    );
    return 2;
  }
  if (isGrouped(ctx)) {
    return 0;
  }
  const changed = changedLines(input.cwd, 'HEAD');
  if (changed <= refuseAt) {
    return 0;
  }
  ctx.io.err(
    `The slice is at ${changed} lines, past ${refuseAt}. `
      + `Cut it before editing more: ${cutLine}.`,
  );
  return 2;
}

type Place = {
  path: string;
  repo: string;
};

function placeOf(ctx: Ctx, input: Input): Place | undefined {
  const item = itemState(
    ctx.store,
    changeWorkflow,
    Number(flag(ctx, '--item')),
  );
  const project = ctx.store.projects().find((p) => p.id === item.projectId);
  if (!project || input.path === '') {
    return undefined;
  }
  const file = resolve(input.cwd, input.path);
  const spots = isGrouped(ctx)
    ? spotsOf(ctx.store, ctx.env.stateDir, item)
    : [];
  return (
    spots.find((spot) => file.startsWith(`${spot.path}${sep}`)) ?? {
      path: input.cwd,
      repo: project.path,
    }
  );
}

function fastNote(ctx: Ctx, input: Input): string[] {
  const place = placeOf(ctx, input);
  const fast = place
    ? readConfig(place.repo, ctx.env.configDir).fast
    : undefined;
  if (place === undefined || fast === undefined) {
    return [];
  }
  const file = relative(place.path, resolve(input.cwd, input.path));
  const ran = runFast(fast, place.path, [
    file,
  ]);
  return ran.ok
    ? []
    : [
        `The fast gate failed on ${file}; fix it before going on:\n${ran.out}`,
      ];
}

function warn(ctx: Ctx, input: Input): number {
  const changed = changedLines(input.cwd, 'HEAD');
  const notes = [
    ...(changed > warnAt && !isGrouped(ctx)
      ? [
          `The slice is at ${changed} lines. Finish the piece you're on, `
            + `then cut: ${cutLine}.`,
        ]
      : []),
    ...fastNote(ctx, input),
  ];
  if (notes.length > 0) {
    ctx.io.out(
      JSON.stringify({
        decision: 'block',
        reason: notes.join('\n\n'),
      }),
    );
  }
  return 0;
}

function bash(ctx: Ctx, input: Input): number {
  if (!/^\s*igor\s+cut\b/.test(input.command)) {
    return 0;
  }
  if (isGrouped(ctx)) {
    ctx.io.err("A build across repos can't be cut. Finish it as one change.");
    return 2;
  }
  const match = cutCommand.exec(input.command);
  if (!match) {
    ctx.io.err(`usage: ${cutLine}`);
    return 2;
  }
  const done = cutSlice(
    {
      base: flag(ctx, '--base'),
      cwd: input.cwd,
      parent: Number(flag(ctx, '--item')),
      store: ctx.store,
      workflow: changeWorkflow,
    },
    match[1] ?? match[2] ?? '',
    match[3] ?? match[4] ?? '',
  );
  ctx.io.err(done.message);
  return 2;
}

function flag(ctx: Ctx, name: string): string {
  return ctx.args[ctx.args.indexOf(name) + 1] ?? '';
}

export async function hook(ctx: Ctx): Promise<number> {
  const kind = ctx.args.at(-1);
  const input = inputOf(await ctx.io.stdin());
  if (kind === 'edit') {
    return edit(ctx, input);
  }
  return kind === 'warn' ? warn(ctx, input) : bash(ctx, input);
}
