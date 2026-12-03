import { demoView, tick } from './demo.ts';
import type { Action } from './keys.ts';
import { onKey, splitKeys } from './keys.ts';
import { render } from './render.ts';
import { paint } from './spans.ts';
import { openScreen } from './term.ts';
import type { View } from './view.ts';

export { demoView };

const later: Record<string, string> = {
  approve: 'approving lands with 4b (move)',
  open: 'sessions open here once the session spike lands',
  push: 'pushing back lands with 4c (pushbacks)',
  retry: 'retrying lands with 4d (the inbox)',
};

function todo(action: Action | undefined): string | undefined {
  if (!action || action.kind === 'quit') {
    return undefined;
  }
  return `TODO: #${action.itemId}: ${later[action.kind]}`;
}

export function runCenter(start: View): Promise<void> {
  const isColored = !process.env.NO_COLOR;
  return new Promise((done) => {
    let view = start;
    const screen = openScreen(input, redraw);
    const timer = setInterval(() => {
      view = tick(view);
      redraw();
    }, 100);
    function redraw(): void {
      const { cols, rows } = screen.size();
      screen.draw(render(view, cols, rows).map((l) => paint(l, isColored)));
    }
    function input(chunk: string): void {
      for (const key of splitKeys(chunk)) {
        const result = onKey(view, key);
        view = {
          ...result.view,
          message: todo(result.action) ?? result.view.message,
        };
        if (result.action?.kind === 'quit') {
          clearInterval(timer);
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
