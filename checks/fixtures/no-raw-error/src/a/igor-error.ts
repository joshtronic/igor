import { IgorError } from '../errors/index.ts';

export function x() {
  throw new IgorError('workflow', 'nope');
}
