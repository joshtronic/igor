import type { Workflow } from '../workflow/index.ts';
import type { History } from './history.ts';

export const malformed: unique symbol = Symbol('malformed');

export type Malformed = typeof malformed;

export type Problem = Malformed | string | undefined;

export type Data = Record<string, unknown>;

export type Apply = (
  history: History,
  data: Data,
  workflow: Workflow,
) => Problem;
