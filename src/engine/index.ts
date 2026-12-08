import { claudeEngine } from './claude.ts';
import { fakeEngine } from './fake.ts';

export type Cap = {
  base: string;
  lines: number;
};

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
  cap?: Cap;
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

export { claudeEngine, fakeEngine };
