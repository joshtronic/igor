import type { Server, Socket } from 'node:net';
import { connect, createServer } from 'node:net';

export type HostProxy = {
  close: () => Promise<void>;
  port: number;
};

type Target = {
  head: Buffer;
  host: string;
  isTunnel: boolean;
  port: number;
};

const headEnd = '\r\n\r\n';

export function isAllowed(host: string, allowHosts: string[]): boolean {
  const name = host.toLowerCase();
  return allowHosts.some((allowed) => {
    const want = allowed.toLowerCase();
    return want.startsWith('*.') ? name.endsWith(want.slice(1)) : name === want;
  });
}

function tunnelTarget(where: string, rest: Buffer): Target {
  const url = new URL(`http://${where}`);
  return {
    head: rest,
    host: url.hostname,
    isTunnel: true,
    port: Number(url.port) || 443,
  };
}

function forwardTarget(lines: string[], rest: Buffer): Target {
  const [method, where, version] = (lines[0] ?? '').split(' ');
  const url = new URL(where ?? '');
  const first = `${method} ${url.pathname}${url.search} ${version}`;
  const head = [
    first,
    ...lines.slice(1),
  ].join('\r\n');
  return {
    head: Buffer.concat([
      Buffer.from(`${head}${headEnd}`),
      rest,
    ]),
    host: url.hostname,
    isTunnel: false,
    port: Number(url.port) || 80,
  };
}

export function targetOf(data: Buffer): Target | undefined {
  const end = data.indexOf(headEnd);
  if (end < 0) {
    return undefined;
  }
  const lines = data.subarray(0, end).toString('latin1').split('\r\n');
  const rest = data.subarray(end + headEnd.length);
  const [method, where = ''] = (lines[0] ?? '').split(' ');
  if (method === 'CONNECT') {
    return URL.canParse(`http://${where}`)
      ? tunnelTarget(where, rest)
      : undefined;
  }
  return URL.canParse(where) ? forwardTarget(lines, rest) : undefined;
}

function refuse(client: Socket, status: string): void {
  client.end(`HTTP/1.1 ${status}\r\nConnection: close${headEnd}`);
}

function relay(client: Socket, target: Target): void {
  const upstream = connect(target.port, target.host, () => {
    if (target.isTunnel) {
      client.write(`HTTP/1.1 200 Connection Established${headEnd}`);
    }
    upstream.write(target.head);
    client.pipe(upstream).pipe(client);
  });
  upstream.on('error', () => refuse(client, '502 Bad Gateway'));
  client.on('close', () => upstream.destroy());
}

function serve(client: Socket, allowHosts: string[]): void {
  let data = Buffer.alloc(0);
  function onData(chunk: Buffer): void {
    data = Buffer.concat([
      data,
      chunk,
    ]);
    if (data.indexOf(headEnd) < 0) {
      return;
    }
    client.off('data', onData);
    const target = targetOf(data);
    if (target === undefined) {
      refuse(client, '400 Bad Request');
    } else if (isAllowed(target.host, allowHosts)) {
      relay(client, target);
    } else {
      refuse(client, '403 Forbidden');
    }
  }
  client.on('data', onData);
  client.on('error', () => client.destroy());
}

function closer(servers: Server[], open: Set<Socket>): () => Promise<void> {
  return async () => {
    for (const socket of open) {
      socket.destroy();
    }
    await Promise.all(
      servers.map(
        (server) => new Promise<void>((done) => server.close(() => done())),
      ),
    );
  };
}

function listening(server: Server, where: number | string): Promise<number> {
  server.unref();
  return new Promise((ready) => {
    function done(): void {
      const address = server.address();
      ready(typeof address === 'object' && address ? address.port : 0);
    }
    if (typeof where === 'number') {
      server.listen(where, '127.0.0.1', done);
    } else {
      server.listen(where, done);
    }
  });
}

export async function startProxy(
  allowHosts: string[],
  socket?: string,
): Promise<HostProxy> {
  const open = new Set<Socket>();
  function handle(client: Socket): void {
    open.add(client);
    client.on('close', () => open.delete(client));
    serve(client, allowHosts);
  }
  const tcp = createServer(handle);
  const servers = [
    tcp,
  ];
  const port = await listening(tcp, 0);
  if (socket !== undefined) {
    const local = createServer(handle);
    servers.push(local);
    await listening(local, socket);
  }
  return {
    port,
    close: closer(servers, open),
  };
}
