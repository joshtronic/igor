import { existsSync, readFileSync } from 'node:fs';
import { createRender } from './render.ts';

export type Follow = {
  isLive: () => boolean;
  out: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
};

const pollMs = 500;

const newline = 10;

export async function followLog(path: string, follow: Follow): Promise<void> {
  const render = createRender();
  let offset = 0;
  while (true) {
    const isLive = follow.isLive();
    const hasLog = existsSync(path);
    const bytes = hasLog ? readFileSync(path) : Buffer.alloc(0);
    const end = bytes.lastIndexOf(newline) + 1;
    const lines = bytes.subarray(offset, Math.max(offset, end)).toString();
    offset = Math.max(offset, end);
    for (const line of lines.split('\n')) {
      for (const shown of render.line(line)) {
        follow.out(shown);
      }
    }
    if (render.isDone()) {
      return;
    }
    if (!isLive) {
      follow.out(
        hasLog
          ? '■ the run ended without a result'
          : '■ the run ended without writing its log',
      );
      return;
    }
    await follow.sleep(pollMs);
  }
}
