import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import type { Server } from 'node:net';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HostProxy } from './proxy.ts';
import { isAllowed, startProxy, targetOf } from './proxy.ts';

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

async function proxyFor(allowHosts: string[]): Promise<HostProxy> {
  const proxy = await startProxy(allowHosts);
  cleanups.push(proxy.close);
  return proxy;
}

function echoServer(): Promise<number> {
  const server: Server = createServer((socket) => socket.pipe(socket));
  cleanups.push(() => {
    server.close();
  });
  return new Promise((ready) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      ready(typeof address === 'object' && address ? address.port : 0);
    });
  });
}

function exchange(port: number, send: string, until: string): Promise<string> {
  return new Promise((done) => {
    let got = '';
    const socket = connect(port, '127.0.0.1', () => socket.write(send));
    socket.on('data', (chunk) => {
      got += chunk.toString();
      if (got.includes(until)) {
        socket.destroy();
        done(got);
      }
    });
    socket.on('close', () => done(got));
  });
}

test('a host is allowed by its exact name or a wildcard parent', () => {
  const allowHosts = [
    'registry.npmjs.org',
    '*.github.com',
  ];
  expect(isAllowed('Registry.NPMjs.org', allowHosts)).toBe(true);
  expect(isAllowed('api.github.com', allowHosts)).toBe(true);
  expect(isAllowed('github.com', allowHosts)).toBe(false);
  expect(isAllowed('evilgithub.com', allowHosts)).toBe(false);
  expect(isAllowed('npmjs.org', allowHosts)).toBe(false);
});

test('a tunnel to an allowed host carries bytes both ways', async () => {
  const echo = await echoServer();
  const proxy = await proxyFor([
    'localhost',
  ]);
  const got = await exchange(
    proxy.port,
    `CONNECT localhost:${echo} HTTP/1.1\r\n\r\nping`,
    'ping',
  );
  expect(got).toBe('HTTP/1.1 200 Connection Established\r\n\r\nping');
});

test('a host off the list is refused with 403', async () => {
  const echo = await echoServer();
  const proxy = await proxyFor([
    'registry.npmjs.org',
  ]);
  const got = await exchange(
    proxy.port,
    `CONNECT localhost:${echo} HTTP/1.1\r\n\r\n`,
    '\r\n\r\n',
  );
  expect(got).toStartWith('HTTP/1.1 403 Forbidden');
});

test('a plain request is sent on in origin form', async () => {
  const echo = await echoServer();
  const proxy = await proxyFor([
    'localhost',
  ]);
  const url = `http://localhost:${echo}/a?b=1`;
  const request = `GET ${url} HTTP/1.1\r\nHost: x\r\n\r\n`;
  const got = await exchange(proxy.port, request, 'Host: x\r\n\r\n');
  expect(got).toBe('GET /a?b=1 HTTP/1.1\r\nHost: x\r\n\r\n');
});

test('a request igor cannot read is refused with 400', async () => {
  const proxy = await proxyFor([
    'localhost',
  ]);
  const got = await exchange(proxy.port, 'GET nowhere\r\n\r\n', '\r\n\r\n');
  expect(got).toStartWith('HTTP/1.1 400 Bad Request');
});

test('an allowed host that does not answer is a 502', async () => {
  const proxy = await proxyFor([
    'localhost',
  ]);
  const got = await exchange(
    proxy.port,
    'CONNECT localhost:1 HTTP/1.1\r\n\r\n',
    '\r\n\r\n',
  );
  expect(got).toStartWith('HTTP/1.1 502 Bad Gateway');
});

test('a head split across packets is read whole', async () => {
  const echo = await echoServer();
  const proxy = await proxyFor([
    'localhost',
  ]);
  const got = await new Promise<string>((done) => {
    const socket = connect(proxy.port, '127.0.0.1', async () => {
      socket.write(`CONNECT localhost:${echo} HTTP/1.1\r\n`);
      await Bun.sleep(30);
      socket.write('\r\n');
    });
    socket.on('data', (chunk) => {
      socket.destroy();
      done(chunk.toString());
    });
  });
  expect(got).toStartWith('HTTP/1.1 200');
  expect(targetOf(Buffer.from('CONNECT a.b HTTP/1.1\r\n'))).toBeUndefined();
  expect(targetOf(Buffer.from('CONNECT [x HTTP/1.1\r\n\r\n'))).toBeUndefined();
  expect(targetOf(Buffer.from('CONNECT a.b HTTP/1.1\r\n\r\n'))).toMatchObject({
    host: 'a.b',
    port: 443,
  });
});

test('a client that resets leaves the proxy serving', async () => {
  const proxy = await proxyFor([
    'localhost',
  ]);
  await new Promise<void>((done) => {
    const socket = connect(proxy.port, '127.0.0.1', () => {
      socket.write('CONNECT loc');
      socket.resetAndDestroy();
      done();
    });
  });
  await Bun.sleep(30);
  const got = await exchange(proxy.port, 'GET nowhere\r\n\r\n', '\r\n\r\n');
  expect(got).toStartWith('HTTP/1.1 400');
});

test('the proxy also answers on a unix socket when given one', async () => {
  const echo = await echoServer();
  const socket = join(mkdtempSync(join(tmpdir(), 'igor-sock-')), 'proxy.sock');
  const proxy = await startProxy(
    [
      'localhost',
    ],
    socket,
  );
  cleanups.push(proxy.close);
  const got = await new Promise<string>((done) => {
    const client = connect(socket, () =>
      client.write(`CONNECT localhost:${echo} HTTP/1.1\r\n\r\n`),
    );
    client.on('data', (chunk) => {
      client.destroy();
      done(chunk.toString());
    });
  });
  expect(got).toStartWith('HTTP/1.1 200');
});

test('a running proxy does not keep its process alive', async () => {
  const script = [
    `import { startProxy } from '${join(import.meta.dir, 'proxy.ts')}';`,
    'await startProxy([], process.argv[2]);',
    "console.log('up');",
  ].join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'igor-alive-'));
  const child = Bun.spawn(
    [
      process.execPath,
      '-e',
      script,
      join(dir, 'proxy.sock'),
    ],
    {
      stdout: 'pipe',
    },
  );
  const timer = setTimeout(() => child.kill(), 5_000);
  expect(await child.exited).toBe(0);
  clearTimeout(timer);
  expect(await new Response(child.stdout).text()).toBe('up\n');
});
