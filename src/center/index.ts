import { dashboardOf, renderDashboard } from './dashboard.ts';
import { demoSource, tick } from './demo.ts';
import { onKey, splitKeys } from './keys.ts';
import { keyHelp, render } from './render.ts';
import type { Line } from './spans.ts';
import { paint } from './spans.ts';
import type { Source } from './store-source.ts';
import { cardOf, storeSource } from './store-source.ts';
import { openScreen } from './term.ts';
import type { View } from './view.ts';
import { selected } from './view.ts';

export type { Source };
export {
  cardOf,
  dashboardOf,
  demoSource,
  keyHelp,
  renderDashboard,
  storeSource,
  tick,
};

type Ticker = (view: View) => View;

function frameOnly(view: View): View {
  return {
    ...view,
    frame: view.frame + 1,
  };
}

export function runCenter(
  source: Source,
  step: Ticker = frameOnly,
): Promise<void> {
  const isColored = !process.env.NO_COLOR;
  return new Promise((done) => {
    let view = source.view();
    const screen = openScreen(input, redraw);
    const timer = setInterval(() => {
      view = step(view);
      view = view.frame % 3 === 0 ? source.reload(view) : view;
      redraw();
    }, 100);
    function redraw(): void {
      const { cols, rows } = screen.size();
      screen.draw(render(view, cols, rows).map((l) => paint(l, isColored)));
    }
    function input(chunk: string): void {
      for (const key of splitKeys(chunk)) {
        const { action, view: next } = onKey(view, key);
        if (action?.kind === 'quit') {
          clearInterval(timer);
          screen.close();
          done();
          return;
        }
        const was = selected(view)?.id;
        const said = action ? source.act(action) : undefined;
        view = action
          ? source.reload({
              ...next,
              message: said,
            })
          : next;
        const now = selected(view)?.id;
        if (now !== undefined && now !== was) {
          source.select?.(now);
        }
      }
      redraw();
    }
    redraw();
  });
}

export function runPanel(draw: (cols: number, rows: number) => Line[]): void {
  const isColored = !process.env.NO_COLOR;
  const screen = openScreen(() => undefined, redraw);
  function redraw(): void {
    const { cols, rows } = screen.size();
    screen.draw(draw(cols, rows).map((l) => paint(l, isColored)));
  }
  setInterval(redraw, 1000);
  redraw();
}
