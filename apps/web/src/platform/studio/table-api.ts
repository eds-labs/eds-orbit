import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile";
import type {
  StudioTableDefinition,
  StudioTableLayout,
  StudioTablePreferences,
} from "../../../../../packages/studio/src/table";
import type { StudioPermissions, StudioVersion } from "./api";
import { studioProjectHref } from "./paths";

export type StudioTableSummary = Pick<
  StudioTableDefinition,
  "id" | "module" | "entity" | "label"
> & {
  permissions: StudioPermissions;
};

export type ActiveStudioTable = {
  layout: StudioTableLayout;
  source: "standard" | "published";
  canEdit: boolean;
  definition?: StudioTableDefinition;
  profile?: StudioProfileResolution;
  preferenceContext?: string;
};

export type StudioTableDetail = {
  table: StudioTableSummary;
  definition: StudioTableDefinition;
  revision: number;
  draft: (StudioVersion & { layout: StudioTableLayout | null }) | null;
  published: (StudioVersion & { layout: StudioTableLayout | null }) | null;
};

export type StudioTablePreferenceResource = {
  revision: number;
  context?: string;
  preferences: StudioTablePreferences;
};

export function studioTablesPath(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/studio/tables`;
}

export function studioTablePath(projectId: string, tableId: string): string {
  return `${studioTablesPath(projectId)}/${encodeURIComponent(tableId)}`;
}

export function studioTableHref(
  projectId: string,
  tableId: string,
  returnTo?: string,
): string {
  const path = `${studioProjectHref(projectId)}/tables/${encodeURIComponent(tableId)}`;
  return returnTo ? `${path}?${new URLSearchParams({ returnTo })}` : path;
}
