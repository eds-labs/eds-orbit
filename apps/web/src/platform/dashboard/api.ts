import type {
  DashboardLayout,
  DashboardPersonalPolicy,
} from "../../../../../packages/studio/src/dashboard";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile";
import type { StudioPermissions, StudioVersion } from "../studio/api";

export type DashboardCatalog = {
  dashboards: { id: string; permissions: StudioPermissions }[];
};

export type DashboardActive = {
  layout: DashboardLayout;
  availableWidgetIds: string[];
  canEdit: boolean;
  canEditPersonal: boolean;
  policy: DashboardPersonalPolicy;
  profile?: StudioProfileResolution | null;
  personal: {
    revision: number;
    baseToken: string;
    hasSaved: boolean;
    status: "standard" | "applied" | "locked" | "incompatible";
    legacyRevision: number | null;
  };
};

export type DashboardDetail = {
  dashboardId: string;
  permissions: StudioPermissions;
  standardLayout: DashboardLayout;
  availableWidgetIds: string[];
  layoutId: string | null;
  revision: number;
  draft: (StudioVersion & { layout: DashboardLayout | null }) | null;
  published: (StudioVersion & { layout: DashboardLayout | null }) | null;
};

export function dashboardPath(projectId: string, id?: string) {
  const base = `/projects/${encodeURIComponent(projectId)}/studio/dashboards`;
  return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
}

export function dashboardStudioHref(projectId: string, id?: string) {
  const query = new URLSearchParams({
    panel: "dashboards",
    project: projectId,
  });
  if (id) query.set("dashboard", id);
  return `/manage/system/studio?${query}`;
}

export function dashboardProjectStudioHref(projectId: string, id?: string) {
  const base = `/p/${encodeURIComponent(projectId)}/studio/dashboards`;
  return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
}

export function dashboardRuntimeHref(projectId: string, id: string) {
  const root = `/p/${encodeURIComponent(projectId)}`;
  if (id === "orbit.home") return root;
  if (id === "erp.overview") return root + "/erp";
  return root + "/dashboard/" + encodeURIComponent(id);
}
