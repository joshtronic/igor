import type { Engine } from '../engine/index.ts';
import type { ItemState } from '../item/index.ts';
import type { ProjectConfig } from '../project/index.ts';
import type { Project, Store } from '../store/index.ts';
import type { Outcome, Workflow } from '../workflow/index.ts';

export type RunnerDeps = {
  briefs: Record<string, string>;
  engine: Engine;
  stateDir: string;
  store: Store;
  browserBin?: string;
  configDir?: string;
  ffmpegBin?: string;
  ghBin?: string;
  now?: () => Date;
  projectId?: number;
  self?: string;
};

export type Worked = {
  itemId: number;
  outcome: Outcome | 'recorded';
  step: string;
  reason?: string;
};

export type Made = {
  brief: string;
  engine: string;
  igor: string;
  model: string;
  rules: string;
  local?: string;
};

export type Spent = {
  cost: number;
  seconds: number;
  tokens: number;
  toolErrors: number;
  turns: number;
};

export type Ctx = {
  base: string;
  cfg: ProjectConfig;
  deps: RunnerDeps;
  item: ItemState;
  now: Date;
  project: Project;
  workflow: Workflow;
  made?: Made;
  spent?: Spent;
};
