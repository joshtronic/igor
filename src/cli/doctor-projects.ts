import { projectWarnings } from '../project/index.ts';
import type { Ctx } from './ctx.ts';

export function projectFindings(ctx: Ctx): {
  fix: string;
  isOk: boolean;
  isOptional: boolean;
  name: string;
}[] {
  return ctx.store.projects().flatMap((project) =>
    projectWarnings(project.path, ctx.env.configDir).map((warning) => ({
      fix: warning,
      isOk: false,
      isOptional: true,
      name: project.name,
    })),
  );
}
