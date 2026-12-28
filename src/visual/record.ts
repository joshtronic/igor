import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Cdp } from './cdp.ts';

const settleMs = 1_500;

const scroll =
  'window.scrollTo({top: document.body.scrollHeight, behavior: "smooth"})';

export type Recording = {
  stop: () => Promise<string | undefined>;
};

export async function startRecording(
  cdp: Cdp,
  ffmpeg: string,
  gif: string,
): Promise<Recording> {
  const frames = `${gif}-frames`;
  mkdirSync(frames, {
    recursive: true,
  });
  let count = 0;
  cdp.on('Page.screencastFrame', (frame) => {
    count += 1;
    const name = `${String(count).padStart(4, '0')}.jpg`;
    writeFileSync(
      join(frames, name),
      Buffer.from(String(frame.data), 'base64'),
    );
    cdp.notify('Page.screencastFrameAck', {
      sessionId: frame.sessionId,
    });
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
  });
  async function stop(): Promise<string | undefined> {
    await cdp.send('Runtime.evaluate', {
      expression: scroll,
    });
    await Bun.sleep(settleMs);
    await cdp.send('Page.stopScreencast');
    const made = Bun.spawnSync(
      [
        ffmpeg,
        '-y',
        '-framerate',
        '8',
        '-i',
        join(frames, '%04d.jpg'),
        '-vf',
        'scale=640:-1',
        gif,
      ],
      {
        stderr: 'pipe',
        stdout: 'pipe',
      },
    );
    return count > 0 && made.exitCode === 0 ? gif : undefined;
  }
  return {
    stop,
  };
}
