import { appendFileSync } from 'node:fs';

export async function logged(
  stream: ReadableStream<Uint8Array>,
  path: string,
): Promise<string> {
  const decoder = new TextDecoder();
  let out = '';
  for await (const chunk of stream) {
    appendFileSync(path, chunk);
    out += decoder.decode(chunk, {
      stream: true,
    });
  }
  return out + decoder.decode();
}
