import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';

type Reply = Record<string, unknown>;

export type Cdp = {
  close: () => void;
  next: (event: string) => Promise<void>;
  send: (method: string, params?: Reply) => Promise<Reply>;
};

export function within<T>(
  work: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  return Promise.race([
    work,
    Bun.sleep(ms).then((): never => {
      throw new IgorError('visual', `${what} took over ${ms / 1_000} s`);
    }),
  ]);
}

type Waiters = {
  events: Map<string, (() => void)[]>;
  replies: Map<number, (reply: Reply) => void>;
};

function heard(waiters: Waiters, text: string, url: string): void {
  const parsed = parseJson(text, url);
  const data = isRecord(parsed) ? parsed : {};
  waiters.replies.get(Number(data.id))?.(
    isRecord(data.result) ? data.result : {},
  );
  const method = String(data.method);
  const woken = waiters.events.get(method) ?? [];
  waiters.events.delete(method);
  for (const wake of woken) {
    wake();
  }
}

export async function connect(url: string): Promise<Cdp> {
  const socket = new WebSocket(url);
  const waiters: Waiters = {
    events: new Map(),
    replies: new Map(),
  };
  let lastId = 0;
  socket.addEventListener('message', (message) =>
    heard(waiters, String(message.data), url),
  );
  await new Promise((open) => socket.addEventListener('open', open));
  function next(event: string): Promise<void> {
    return new Promise((wake) =>
      waiters.events.set(event, [
        ...(waiters.events.get(event) ?? []),
        (): void => wake(),
      ]),
    );
  }
  function send(method: string, params: Reply = {}): Promise<Reply> {
    lastId += 1;
    const id = lastId;
    socket.send(
      JSON.stringify({
        id,
        method,
        params,
      }),
    );
    return new Promise((done) => waiters.replies.set(id, done));
  }
  return {
    next,
    send,
    close: (): void => socket.close(),
  };
}
