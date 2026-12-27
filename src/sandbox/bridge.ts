import { connect, createServer } from 'node:net';

const [port, socket] = process.argv.slice(2);

createServer((client) => {
  const upstream = connect(socket ?? '');
  client.pipe(upstream).pipe(client);
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
}).listen(Number(port), '127.0.0.1');
