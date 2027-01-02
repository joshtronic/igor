export { killGroup } from './runs.ts';

import { fakeEngine } from './fake.ts';
import { extensionPath, piEngine } from './pi-engine.ts';
import { settingsEnv } from './pi-extension.ts';
import { parsePiStream } from './pi-stream.ts';
import { streamEvents } from './stream.ts';

export type RunRequest = {
  allowHosts: string[];
  brief: string;
  context: string;
  cwd: string;
  logPath: string;
  maxTurns: number;
  schema: object;
  step: string;
  timeoutMs: number;
  cut?: {
    command: string;
  };
  dirs?: string[];
  model?: string;
  tools?: string[];
};

export type Outcome =
  | 'api_unavailable'
  | 'auth_failed'
  | 'crash'
  | 'model_unavailable'
  | 'refusal'
  | 'success'
  | 'timeout'
  | 'turn_limit'
  | 'usage_limit';

export type RunResult = {
  log: string;
  result: Outcome;
  artifact?: unknown;
  reason?: string;
  retryAt?: string;
  usage?: {
    cost: number;
    inputTokens: number;
    outputTokens: number;
    toolErrors: number;
    turns: number;
  };
};

export type Engine = {
  name: string;
  run: (req: RunRequest) => Promise<RunResult>;
  model?: string;
};

export type { PiSettings } from './pi-extension.ts';
export { scratchDir } from './spawn.ts';
export {
  extensionPath,
  fakeEngine,
  parsePiStream,
  piEngine,
  settingsEnv,
  streamEvents,
};
