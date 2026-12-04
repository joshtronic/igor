export function tidy(): number {
  try {
    return 1;
  } finally {
    console.log('done');
  }
}

export function disposed(): number {
  using stack = new DisposableStack();
  stack.defer(() => console.log('done'));
  return 1;
}
