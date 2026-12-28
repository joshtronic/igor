import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';

type Reply = Record<string, unknown>;

export type Cdp = {
  close: () => void;
  next: (event: string) => Promise<void>;
  notify: (method: string, params?: Reply) => number;
  on: (event: string, heard: (params: Reply) => void) => unknown;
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
  listeners: Map<string, (params: Reply) => void>;
  replies: Map<number, (reply: Reply) => void>;
};

function heard(waiters: Waiters, text: string, url: string): void {
  const parsed = parseJson(text, url);
  const data = isRecord(parsed) ? parsed : {};
  waiters.replies.get(Number(data.id))?.(
    isRecord(data.result) ? data.result : {},
  );
  const method = String(data.method);
  waiters.listeners.get(method)?.(isRecord(data.params) ? data.params : {});
  const woken = waiters.events.get(method) ?? [];
  waiters.events.delete(method);
  for (const wake of woken) {
    wake();
  }
}

function closedOn(socket: WebSocket): Promise<never> {
  const closed = new Promise<never>((_, fail) =>
    socket.addEventListener('close', () =>
      fail(new IgorError('visual', 'the browser closed its connection')),
    ),
  );
  closed.then(undefined, (error: unknown) => error);
  return closed;
}

function eventOf(
  waiters: Waiters,
  closed: Promise<never>,
  event: string,
): Promise<void> {
  const woken = new Promise<void>((wake) =>
    waiters.events.set(event, [
      ...(waiters.events.get(event) ?? []),
      (): void => wake(),
    ]),
  );
  return Promise.race([
    woken,
    closed,
  ]);
}

export async function connect(url: string): Promise<Cdp> {
  const socket = new WebSocket(url);
  const waiters: Waiters = {
    events: new Map(),
    listeners: new Map(),
    replies: new Map(),
  };
  let lastId = 0;
  socket.addEventListener('message', (message) =>
    heard(waiters, String(message.data), url),
  );
  const closed = closedOn(socket);
  await new Promise((open) => socket.addEventListener('open', open));
  function notify(method: string, params: Reply = {}): number {
    lastId += 1;
    socket.send(
      JSON.stringify({
        method,
        params,
        id: lastId,
      }),
    );
    return lastId;
  }
  function send(method: string, params: Reply = {}): Promise<Reply> {
    const id = notify(method, params);
    return Promise.race([
      new Promise<Reply>((done) => waiters.replies.set(id, done)),
      closed,
    ]);
  }
  return {
    notify,
    send,
    close: (): void => socket.close(),
    next: (event): Promise<void> => eventOf(waiters, closed, event),
    on: (event, listener): unknown => waiters.listeners.set(event, listener),
  };
}
