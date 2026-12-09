import { changedLines } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { cutSlice } from '../runner/index.ts';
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
};

function inputOf(text: string): Input {
  const v = parseJson(text, 'hook input');
  const tool = isRecord(v) && isRecord(v.tool_input) ? v.tool_input : {};
  return {
    command: typeof tool.command === 'string' ? tool.command : '',
    cwd: isRecord(v) && typeof v.cwd === 'string' ? v.cwd : '',
  };
}

function edit(c: Ctx, input: Input): number {
  const n = changedLines(input.cwd, 'HEAD');
  if (n <= refuseAt) {
    return 0;
  }
  c.io.err(
    `The slice is at ${n} lines, past ${refuseAt}. `
      + `Cut it before editing more: ${cutLine}.`,
  );
  return 2;
}

function warn(c: Ctx, input: Input): number {
  const n = changedLines(input.cwd, 'HEAD');
  if (n > warnAt) {
    c.io.out(
      JSON.stringify({
        decision: 'block',
        reason:
          `The slice is at ${n} lines. Finish the piece you're on, `
          + `then cut: ${cutLine}.`,
      }),
    );
  }
  return 0;
}

function bash(c: Ctx, input: Input, parent: number): number {
  if (!/^\s*igor\s+cut\b/.test(input.command)) {
    return 0;
  }
  const m = cutCommand.exec(input.command);
  if (!m) {
    c.io.err(`usage: ${cutLine}`);
    return 2;
  }
  const done = cutSlice(
    {
      parent,
      cwd: input.cwd,
      store: c.store,
      w: changeWorkflow,
    },
    m[1] ?? m[2] ?? '',
    m[3] ?? m[4] ?? '',
  );
  c.io.err(done.message);
  return 2;
}

export async function hook(c: Ctx): Promise<number> {
  const [kind = ''] = c.args;
  const parent = Number(c.args[c.args.indexOf('--item') + 1]);
  const input = inputOf(await c.io.stdin());
  if (kind === 'edit') {
    return edit(c, input);
  }
  return kind === 'warn' ? warn(c, input) : bash(c, input, parent);
}
