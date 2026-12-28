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
      const events: Record<string, unknown[]> = {
        'Page.navigate': [
          {
            method: 'Page.loadEventFired',
          },
        ],
        'Page.startScreencast': [
          1,
          2,
        ].map((frame) => ({
          method: 'Page.screencastFrame',
          params: {
            data: Buffer.from(`frame ${frame}`).toString('base64'),
            sessionId: frame,
          },
        })),
      };
      for (const event of events[String(asked.method)] ?? []) {
        socket.send(JSON.stringify(event));
      }
    },
  },
});

console.error(
  `DevTools listening on ws://127.0.0.1:${server.port}/devtools/browser/1`,
);
