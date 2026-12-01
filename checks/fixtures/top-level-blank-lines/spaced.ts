import { join } from 'node:path';
import ts from 'typescript';

export const a = join('a', ts.version);

export function b(): number {
  return 1;
}
