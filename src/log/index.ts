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

function described(error: unknown): Logged {
  if (error instanceof SuppressedError) {
    return {
      cause: described(error.error),
      message: error.message,
      suppressed: described(error.suppressed),
    };
  }
  if (!(error instanceof Error)) {
    return {
      message: String(error),
    };
  }
  return {
    message: error.message,
    stack: error.stack,
    ...(error instanceof IgorError
      ? {
          area: error.area,
        }
      : {}),
    ...(error.cause === undefined
      ? {}
      : {
          cause: described(error.cause),
        }),
  };
}

function headline(error: unknown): string {
  if (error instanceof SuppressedError) {
    return headline(error.suppressed);
  }
  return error instanceof Error ? error.message : String(error);
}

export function logError(
  stateDir: string,
  error: unknown,
  now = new Date(),
): string {
  mkdirSync(stateDir, {
    recursive: true,
  });
  const file = join(stateDir, 'igor.log');
  const entry = {
    at: now.toISOString(),
    ...described(error),
  };
  appendFileSync(file, `${JSON.stringify(entry)}\n`, {
    mode: 0o600,
  });
  return `igor: ${headline(error)} (logged to ${file})`;
}
