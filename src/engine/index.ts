import { claudeEngine } from './claude.ts';
import { fakeEngine } from './fake.ts';
import { piEngine } from './pi-engine.ts';
import { parseStream, streamEvents } from './stream.ts';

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
};

export type Outcome =
  | 'api_unavailable'
  | 'crash'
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
    inputTokens: number;
    outputTokens: number;
  };
};

export type Engine = {
  run: (req: RunRequest) => Promise<RunResult>;
};

export { claudeEngine, fakeEngine, parseStream, piEngine, streamEvents };
