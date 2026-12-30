type Run = (argv: string[]) => {
  code: number;
  out: string;
};

export function knownModels(run: Run): string[] | undefined {
  const listed = run([
    'env',
    'PI_OFFLINE=1',
    'pi',
    '--list-models',
  ]);
  if (listed.code !== 0 || !listed.out.startsWith('provider')) {
    return undefined;
  }
  return listed.out
    .split('\n')
    .slice(1)
    .map((row) => row.trim().split(/\s+/).slice(0, 2).join('/'))
    .filter((model) => model !== '');
}

export function isSignedIn(run: Run, model: string): boolean {
  return (
    run([
      'pi',
      'auth',
      'check',
      '--model',
      model,
    ]).code === 0
  );
}
