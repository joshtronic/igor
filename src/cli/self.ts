export function quoted(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`;
}

export function selfCommand(
  stateDir: string,
  socket: string | undefined,
  ...args: string[]
): string {
  const env = [
    `IGOR_STATE_DIR=${quoted(stateDir)}`,
    ...(socket
      ? [
          `IGOR_TMUX_SOCKET=${quoted(socket)}`,
        ]
      : []),
  ];
  return [
    'env',
    ...env,
    quoted(process.execPath),
    quoted(Bun.main),
    ...args.map(quoted),
  ].join(' ');
}
