import { type Action, onKey, splitKeys } from './keys.ts';
import { render } from './render.ts';
import { openScreen } from './term.ts';
import type { View } from './view.ts';

export { demoView } from './demo.ts';

const later: Record<string, string> = {
  approve: 'approving lands with 4b (move)',
  push: 'pushing back lands with 4c (pushbacks)',
  retry: 'retrying lands with 4d (the inbox)',
};

function todo(action: Action | undefined): string | undefined {
  if (!action || action.kind === 'quit') {
    return undefined;
  }
  if (action.kind === 'show') {
    return undefined;
  }
  return `TODO: #${action.itemId}: ${later[action.kind]}`;
}

export function runCenter(start: View): Promise<void> {
  return new Promise((done) => {
    let view = start;
    const screen = openScreen(input, redraw);
    function redraw(): void {
      const { cols, rows } = screen.size();
      screen.draw(render(view, cols, rows));
    }
    function input(chunk: string): void {
      for (const key of splitKeys(chunk)) {
        const result = onKey(view, key);
        view = {
          ...result.view,
          message: todo(result.action) ?? result.view.message,
        };
        if (key === '\x03' || result.action?.kind === 'quit') {
          screen.close();
          done();
          return;
        }
      }
      redraw();
    }
    redraw();
  });
}
