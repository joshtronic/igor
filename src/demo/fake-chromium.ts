#!/usr/bin/env bun
import { isRecord, parseJson } from '../json/index.ts';

let current = 'about:blank';

const server = Bun.serve({
  fetch(req, srv): Response | undefined {
    const path = new URL(req.url).pathname;
    if (path === '/json/list') {
      return Response.json([
        {
          type: 'page',
          webSocketDebuggerUrl: `ws://127.0.0.1:${srv.port}/devtools/page/1`,
        },
      ]);
    }
    return srv.upgrade(req)
      ? undefined
      : new Response('', {
          status: 404,
        });
  },
  port: 0,
  websocket: {
    message(socket, text): void {
      const asked = parseJson(String(text), 'cdp');
      if (!isRecord(asked)) {
        return;
      }
      const params = isRecord(asked.params) ? asked.params : {};
      if (asked.method === 'Page.navigate') {
        current = String(params.url);
      }
      if (current.endsWith('/crash')) {
        process.exit(1);
      }
      const result =
        asked.method === 'Page.captureScreenshot'
          ? {
              data: Buffer.from(`shot of ${current}`).toString('base64'),
            }
          : {};
      socket.send(
        JSON.stringify({
          result,
          id: asked.id,
        }),
      );
      if (asked.method === 'Page.navigate') {
        socket.send(
          JSON.stringify({
            method: 'Page.loadEventFired',
          }),
        );
      }
    },
  },
});

console.error(
  `DevTools listening on ws://127.0.0.1:${server.port}/devtools/browser/1`,
);
