import type { Family } from './created.ts';

export type Failure = {
  reason: string;
  step: string;
};

export type Pushback = {
  id: number;
  note: string;
  step: string;
};

export type History = {
  abandoned: string | undefined;
  after: number | undefined;
  artifacts: Record<string, unknown>;
  bounced: Failure | undefined;
  failedRun:
    | {
        reason: string;
        step: string;
      }
    | undefined;
  failures: Record<string, number>;
  family: Family | undefined;
  isOnOrigin: boolean;
  lastReason: Failure | undefined;
  open: Pushback[];
  proposed: unknown;
  shelved: string | undefined;
  step: string;
  title: string | undefined;
};
