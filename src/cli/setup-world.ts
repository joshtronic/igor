import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../store/index.ts';
import type { Ask, Ctx } from './ctx.ts';
import type { ModelProbe } from './setup-models.ts';
import { io } from './world.ts';

export type Asking = {
  ask: Ask;
  asked: string[];
  configDir: string;
  ctx: Ctx;
  said: string[];
};

export function asking(answers: string[], curlBin?: string): Asking {
  const root = mkdtempSync(join(tmpdir(), 'igor-setup-'));
  const asked: string[] = [];
  const said: string[] = [];
  const configDir = join(root, 'config');
  const ask: Ask = (question, secret = false) => {
    asked.push(secret ? '(hidden)' : question);
    return Promise.resolve(answers.shift());
  };
  const ctx: Ctx = {
    args: [],
    env: {
      configDir,
      curlBin,
      cwd: root,
      stateDir: join(root, 'state'),
    },
    io: {
      ...io(said, said, 0),
      ask,
    },
    store: openStore(join(root, 'state')),
  };
  return {
    ask,
    asked,
    configDir,
    ctx,
    said,
  };
}

export function piWith(
  models: string[] | undefined,
  signedOut: string[] = [],
): ModelProbe {
  return {
    keyProblem: () => 'no key',
    piModels: () => ({}),
    run: (
      argv,
    ): {
      code: number;
      out: string;
    } => {
      if (argv.includes('--list-models')) {
        return models === undefined
          ? {
              code: 1,
              out: '',
            }
          : {
              code: 0,
              out: [
                'provider model',
                ...models,
              ].join('\n'),
            };
      }
      return {
        code: signedOut.includes(argv.at(-1) ?? '') ? 1 : 0,
        out: '',
      };
    },
  };
}
