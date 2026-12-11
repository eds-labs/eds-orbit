import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { Label } from "@/platform/shell/types";
import type {
  StudioProfileDocument,
  StudioProfileRole,
  StudioProfileView,
} from "../../../../../packages/studio/src/profile";
import type { SalesOrderReferenceProfile } from "../../../../../packages/studio/src/profile-references";
import { studioProjectHref } from "./paths";

export type ProfileOrigin = "project" | "organization";
export type ProfileVersionStatus = "draft" | "published" | "archived";

export type ProfileRevision = {
  revision: number;
  status: ProfileVersionStatus;
  createdAt: string;
  createdBy: string;
  document: StudioProfileDocument;
};

type ProfileIdentity = {
  id: string;
  revision: number;
  origin: ProfileOrigin;
  archived: boolean;
  updatedAt: string;
};

export type ProfileSummary = ProfileIdentity & {
  document: StudioProfileDocument;
  status: ProfileVersionStatus;
};
export type ProfileDetail = ProfileIdentity & {
  draft: ProfileRevision | null;
  published: ProfileRevision | null;
};
export type ProfileReference = {
  key: SalesOrderReferenceProfile;
  label: Label;
};

export type ProfilesResponse = {
  profiles: ProfileSummary[];
  canManage: boolean;
  canManageOrganizationTemplates: boolean;
  references?: ProfileReference[];
};

export type ProfileViewChoice = {
  key: string;
  id?: string;
  kind: StudioProfileView["kind"];
  module: string;
  label: Label;
  layoutId: string | null;
  revisions: Array<{ revision: number; name: string }>;
};
export type ProfileCatalog = {
  views: ProfileViewChoice[];
  members: Array<{ id: string; name: string; role: StudioProfileRole["role"] }>;
  modules: Array<{ id: string; label?: Label }>;
  canManageOrganizationTemplates: boolean;
};
export type ProfileTemplate = { id: string; name: string; createdAt: string };

export const studioProfilesLabel: Label = {
  de: "Layoutprofile",
  en: "Layout profiles",
};

export function isProfileAdminId(
  value: string | null | undefined,
): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
  );
}

export function profileAdminPath(projectId: string, profileId?: string) {
  const base = `/projects/${encodeURIComponent(projectId)}/studio/profiles`;
  return profileId ? `${base}/${encodeURIComponent(profileId)}` : base;
}

export function profileAdminHref(
  projectId: string,
  profileId?: string,
  system = false,
) {
  if (system) {
    const params = new URLSearchParams({
      panel: "profiles",
      project: projectId,
    });
    if (profileId) params.set("profile", profileId);
    return `/manage/system/studio?${params}`;
  }
  const base = `${studioProjectHref(projectId)}/profiles`;
  return profileId ? `${base}/${encodeURIComponent(profileId)}` : base;
}

export function profileCandidatePath(
  projectId: string,
  view: Extract<StudioProfileView, { source: "revision" }>,
) {
  return `${profileAdminPath(projectId)}/candidate?${new URLSearchParams({
    viewKey: view.viewKey,
    kind: view.kind,
    layoutId: view.layoutId,
    revision: String(view.revision),
  })}`;
}

export function profileAdminError(error: unknown, locale: Locale): string {
  const de = locale === "de";
  if (error instanceof ApiError) {
    if (error.status === 403)
      return de
        ? "Du hast keine Berechtigung für diese Aktion."
        : "You are not allowed to perform this action.";
    if (error.status === 404)
      return de
        ? "Das Profil oder die Ansicht ist nicht verfügbar."
        : "This profile or view is unavailable.";
    if (error.code === "STUDIO_PROFILE_REVISION_CONFLICT")
      return de
        ? "Die Revision wurde inzwischen geändert. Lade den aktuellen Stand."
        : "The revision has changed. Reload the current version.";
    if (error.code === "STUDIO_PROFILE_ASSIGNMENT_CONFLICT")
      return de
        ? "Ein veröffentlichtes Profil hat überlappende Zuordnungen und dieselbe Priorität. Ändere die Zuordnungen oder Priorität im Entwurf."
        : "A published profile has overlapping assignments at the same priority. Change the draft assignments or priority.";
    if (error.code === "STUDIO_PROFILE_DEFAULT_CONFLICT")
      return de
        ? "Das Projekt hat bereits ein anderes Standardprofil."
        : "This project already has another default profile.";
    if (error.code === "STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT")
      return de
        ? "Das Profil enthält projektspezifische Werte. Entferne sie vor dem Erstellen der Organisationsvorlage."
        : "This profile contains project-specific values. Remove them before creating an organization template.";
    if (error.status === 400 || error.status === 422)
      return de
        ? "Prüfe die Profilkonfiguration und ihre Ansichtszuteilungen."
        : "Check the profile configuration and its view assignments.";
  }
  return de
    ? "Die Aktion ist fehlgeschlagen. Versuche es erneut."
    : "The action failed. Try again.";
}
