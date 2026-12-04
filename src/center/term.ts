const enter = '\x1b[?1049h\x1b[?25l\x1b[2J';

const leave = '\x1b[?25h\x1b[?1049l';

export type Screen = {
  close: () => void;
  draw: (lines: string[]) => void;
  size: () => {
    cols: number;
    rows: number;
  };
};

export function openScreen(
  onInput: (chunk: string) => void,
  onResize: () => void,
): Screen {
  const { stdin, stdout } = process;
  let isOpen = true;
  function close(): void {
    if (isOpen) {
      isOpen = false;
      stdout.write(leave);
      stdin.setRawMode(false);
      stdin.pause();
    }
  }
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.on('data', onInput);
  stdin.resume();
  stdout.on('resize', () => {
    stdout.write('\x1b[2J');
    onResize();
  });
  process.on('exit', close);
  process.on('SIGTERM', () => process.exit(143));
  stdout.write(enter);
  return {
    close,
    draw: (lines): void => {
      stdout.write(`\x1b[H${lines.join('\r\n')}`);
    },
    size: (): {
      cols: number;
      rows: number;
    } => ({
      cols: stdout.columns,
      rows: stdout.rows,
    }),
  };
}
