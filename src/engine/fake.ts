import type { Engine, RunRequest, RunResult } from './index.ts';

export function fakeEngine(
  script: Record<string, (req: RunRequest) => RunResult>,
): Engine {
  return {
    name: 'fake',
    run: (req): Promise<RunResult> => {
      const play = script[req.step];
      return Promise.resolve(
        play
          ? play(req)
          : {
              log: req.logPath,
              reason: `the fake engine has no script for ${req.step}`,
              result: 'crash',
            },
      );
    },
  };
}
