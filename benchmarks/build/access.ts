export function isAllowed(
  grants: readonly {
    active: unknown;
    role: string;
    workspace: string;
  }[],
  workspace: string,
  role: string,
): boolean {
  return grants.some(
    (g) => g.active === true && g.workspace === workspace && g.role === role,
  );
}
