import { isRecord } from '../json/index.ts';
import { isUsageLimit, resetAt } from './usage.ts';

type Context = {
  hasPendingMessages: () => boolean;
  isIdle: () => boolean;
  ui: {
    notify: (message: string) => void;
  };
};

export type Handler = (event: Record<string, unknown>, ctx: Context) => void;

type Api = {
  on: (event: string, handler: Handler) => void;
  sendMessage: (
    message: {
      content: string;
      customType: string;
      display: boolean;
    },
    options: {
      triggerTurn: boolean;
    },
  ) => void;
};

function schedule(pi: Api, ctx: Context, at: number): () => void {
  let timer: ReturnType<typeof setTimeout>;
  function wait(): void {
    const delay = at - Date.now();
    if (delay > 0) {
      timer = setTimeout(wait, Math.min(delay, 86_400_000));
    } else if (ctx.isIdle() && !ctx.hasPendingMessages()) {
      pi.sendMessage(
        {
          content:
            'Continue after the usage limit. Verify prior work before '
            + 'repeating any action.',
          customType: 'igor-retry',
          display: true,
        },
        {
          triggerTurn: true,
        },
      );
    }
  }
  ctx.ui.notify(
    `Usage limit. Igor will retry at ${new Date(at).toISOString()}`,
  );
  wait();
  return () => clearTimeout(timer);
}

export default function retry(pi: Api): void {
  let cancel: (() => void) | undefined;
  let error: string | undefined;
  function reset(): void {
    cancel?.();
    cancel = undefined;
    error = undefined;
  }
  for (const event of [
    'agent_start',
    'input',
    'model_select',
    'session_shutdown',
  ]) {
    pi.on(event, reset);
  }
  pi.on('message_end', ({ message }) => {
    if (isRecord(message) && message.role === 'assistant') {
      const reason = String(message.errorMessage ?? '');
      error =
        message.stopReason === 'error' && isUsageLimit(reason)
          ? reason
          : undefined;
    }
  });
  pi.on('agent_settled', (event, ctx) => {
    const reason = error;
    error = undefined;
    if (reason && !event.aborted) {
      const time = resetAt(reason);
      cancel = schedule(
        pi,
        ctx,
        time ? Date.parse(time) : Date.now() + 900_000,
      );
    }
  });
}
