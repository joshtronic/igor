import type { Result } from './keys.ts';
import { onKey } from './keys.ts';
import type { View } from './view.ts';

export function press(view: View, ...keys: string[]): Result {
  let result: Result = {
    view,
  };
  for (const key of keys) {
    result = onKey(result.view, key);
  }
  return result;
}
