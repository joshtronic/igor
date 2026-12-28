export const areas = [
  'bench',
  'center',
  'checks',
  'cli',
  'engine',
  'forge',
  'item',
  'json',
  'machine',
  'project',
  'pushback',
  'runner',
  'session',
  'store',
  'visual',
  'workflow',
] as const;

export type Area = (typeof areas)[number];

export class IgorError extends Error {
  readonly area: Area;

  constructor(area: Area, message: string) {
    super(`[${area}] ${message}`);
    this.name = 'IgorError';
    this.area = area;
  }
}
