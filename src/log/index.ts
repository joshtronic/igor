import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';

type Logged = {
  message: string;
  area?: string;
  cause?: Logged;
  stack?: string;
  suppressed?: Logged;
};

function described(e: unknown): Logged {
  if (e instanceof SuppressedError) {
    return {
      cause: described(e.error),
      message: e.message,
      suppressed: described(e.suppressed),
    };
  }
  if (!(e instanceof Error)) {
    return {
      message: String(e),
    };
  }
  return {
    message: e.message,
    stack: e.stack,
    ...(e instanceof IgorError
      ? {
          area: e.area,
        }
      : {}),
    ...(e.cause === undefined
      ? {}
      : {
          cause: described(e.cause),
        }),
  };
}

function headline(e: unknown): string {
  if (e instanceof SuppressedError) {
    return headline(e.suppressed);
  }
  return e instanceof Error ? e.message : String(e);
}

export function logError(
  stateDir: string,
  e: unknown,
  now = new Date(),
): string {
  mkdirSync(stateDir, {
    recursive: true,
  });
  const file = join(stateDir, 'igor.log');
  const entry = {
    at: now.toISOString(),
    ...described(e),
  };
  appendFileSync(file, `${JSON.stringify(entry)}\n`, {
    mode: 0o600,
  });
  return `igor: ${headline(e)} (logged to ${file})`;
}
