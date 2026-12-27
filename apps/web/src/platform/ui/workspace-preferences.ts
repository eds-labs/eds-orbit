export type WorkspacePreferenceScope = {
  userId: string;
  workspaceId: string;
  projectId: string;
  viewKey: string;
};

export type PanePreference = { height: number; collapsed: boolean };

export const minimumQuickHeight = 180;
export const maximumQuickHeight = 560;
export const defaultPanePreference: PanePreference = { height: 330, collapsed: false };

export function workspacePreferenceKey(
  type: "pane" | "tab" | "context",
  scope: WorkspacePreferenceScope | null,
): string | null {
  if (!scope) return null;
  const identifiers = [scope.userId, scope.workspaceId, scope.projectId, scope.viewKey];
  if (identifiers.some((id) => !id.trim())) return null;
  return `orbit.workspace.${type}.v1.${encodeURIComponent(JSON.stringify(identifiers))}`;
}

export function parsePanePreference(
  raw: string | null,
  fallback: PanePreference = defaultPanePreference,
): PanePreference {
  if (!raw) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || !("height" in value) || !("collapsed" in value)) {
      return fallback;
    }
    const { height, collapsed } = value;
    if (typeof height !== "number" || !Number.isFinite(height) || typeof collapsed !== "boolean") {
      return fallback;
    }
    return {
      height: Math.min(maximumQuickHeight, Math.max(minimumQuickHeight, Math.round(height))),
      collapsed,
    };
  } catch {
    return fallback;
  }
}

export function isWorkspaceTabId(value: string | null): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}
