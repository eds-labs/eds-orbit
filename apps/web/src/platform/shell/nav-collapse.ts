export type NavCollapseScope = {
  userId: string;
  workspaceId: string;
  projectId: string;
};

/** A new schema deliberately ignores the former unscoped module-group state. */
export function collapseStorageKey(scope: NavCollapseScope, namespace = "business"): string {
  return `orbit.nav.${namespace}.v1:${[scope.userId, scope.workspaceId, scope.projectId].map(encodeURIComponent).join(":")}`;
}

export function readOpenGroups(
  scope: NavCollapseScope,
  activeGroupId?: string,
  namespace?: string,
): Set<string> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(collapseStorageKey(scope, namespace)) ?? "null",
    );
    if (
      value &&
      typeof value === "object" &&
      "version" in value &&
      value.version === 1 &&
      "open" in value &&
      Array.isArray(value.open)
    )
      return new Set(
        value.open.filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && id.length < 100,
        ),
      );
  } catch {
    /* Storage is optional; the current area remains reachable. */
  }
  return new Set(activeGroupId ? [activeGroupId] : []);
}

export function writeOpenGroups(
  scope: NavCollapseScope,
  open: ReadonlySet<string>,
  namespace?: string,
): void {
  try {
    localStorage.setItem(
      collapseStorageKey(scope, namespace),
      JSON.stringify({ version: 1, open: [...open] }),
    );
  } catch {
    /* Keep the in-memory preference when storage is unavailable. */
  }
}
