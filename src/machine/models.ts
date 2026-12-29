import { IgorError } from '../errors/index.ts';
import { isRecord } from '../json/index.ts';

export const roles = [
  'build',
  'review',
  'session',
  'advise',
] as const;

export const workRoles: Role[] = [
  'build',
  'review',
  'session',
];

export type Role = (typeof roles)[number];

export type Models = Partial<Record<Role, string>>;

export function isRole(value: string): value is Role {
  return roles.some((r) => r === value);
}

export function checkModels(value: unknown): Models {
  if (value === undefined) {
    return {};
  }
  const models = isRecord(value) ? value : {};
  const bad = Object.entries(models).find(
    ([role, model]) => !isRole(role) || typeof model !== 'string',
  );
  if (!isRecord(value) || bad) {
    throw new IgorError(
      'machine',
      `models must map ${roles.join(', ')} to a provider/model`,
    );
  }
  return Object.fromEntries(
    roles.flatMap((r) => {
      const model = models[r];
      return typeof model === 'string'
        ? [
            [
              r,
              model,
            ],
          ]
        : [];
    }),
  );
}
