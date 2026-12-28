import { statsReport } from '../stats/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';

const line = 'stats [--days <n>] [--project <name>]';

type Asked = {
  days: number;
  project?: string;
};

function askedOf(args: string[]): Asked | undefined {
  const asked: Asked = {
    days: 7,
  };
  for (let at = 0; at < args.length; at += 2) {
    const value = args[at + 1];
    if (args[at] === '--days' && value && /^[1-9]\d*$/.test(value)) {
      asked.days = Number(value);
    } else if (args[at] === '--project' && value) {
      asked.project = value;
    } else {
      return undefined;
    }
  }
  return asked;
}

export function stats(ctx: Ctx): number {
  const asked = askedOf(ctx.args);
  if (!asked) {
    return usage(ctx, line);
  }
  const project = ctx.store.projects().find((p) => p.name === asked.project);
  if (asked.project && !project) {
    ctx.io.err(`no project named ${asked.project}`);
    return 1;
  }
  const items = new Set(
    ctx.store
      .items()
      .filter((i) => !project || i.projectId === project.id)
      .map((i) => i.id),
  );
  const events = ctx.store.events().filter((e) => items.has(e.itemId));
  for (const each of statsReport(events, new Date(), asked.days)) {
    ctx.io.out(each);
  }
  return 0;
}
