export function quiet(): number {
  try {
    return 1;
  } catch {
    return 0;
  }
}

export function unused(): number {
  try {
    return 1;
  } catch (e) {
    return 0;
  }
}

export function used(): string {
  try {
    return 'ok';
  } catch (e) {
    return String(e);
  }
}
