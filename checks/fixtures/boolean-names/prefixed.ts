export function isOpen(): boolean {
  return true;
}

export function hasItems(list: string[]): boolean {
  return list.length > 0;
}

export function canRetry(): boolean {
  return true;
}

export function shouldStop(): boolean {
  return false;
}

export function didFinish(): boolean {
  return true;
}

export async function willShip(): Promise<boolean> {
  return true;
}

export function isText(value: unknown): value is string {
  return typeof value === 'string';
}
