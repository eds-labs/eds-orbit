import type {
  StudioField,
  StudioLayout,
  StudioView,
  studioComponents,
} from "../../../../../packages/studio/src/layout";
import type { StudioPersonalFormPolicy } from "../../../../../packages/studio/src/profile-personal.ts";
import type { Label } from "@/platform/shell/types";

export type StudioPermissions = {
  view: boolean;
  edit: boolean;
  publish: boolean;
  restore: boolean;
  admin: boolean;
};

export type StudioViewSummary = {
  key: string;
  module: string;
  entity: string;
  label: Label;
  permissions: StudioPermissions;
};

export type StudioViews = { views: StudioViewSummary[] };

export type StudioVersion = {
  revision: number;
  status: "draft" | "published" | "archived";
  name: string;
  schemaVersion: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  publishedBy: string | null;
  publishedAt: string | null;
};

type StudioStoredVersion = StudioVersion & {
  layout: StudioLayout | null;
  compatible: boolean;
};

export type StudioDetail = {
  view: StudioViewSummary;
  fields: readonly StudioField[];
  components: ReadonlyArray<(typeof studioComponents)[number]>;
  definition?: Partial<
    Pick<
      StudioView,
      | "layoutTypes"
      | "conditionSources"
      | "complexComponents"
      | "modes"
      | "limits"
      | "previewContexts"
      | "conditionallyRequiredFields"
    >
  >;
  standardLayout: StudioLayout;
  layoutId: string | null;
  draft: StudioStoredVersion | null;
  published: StudioStoredVersion | null;
  revision: number;
};

export type StudioPersonalDetail = {
  detail: StudioDetail;
  status: "none" | "applied" | "rebased" | "incompatible" | "locked";
  revision: number;
  hasSaved: boolean;
  base: {
    layoutId: string | null;
    layoutRevision: number | null;
    profileId: string | null;
    profileRevision: number | null;
  };
  baseToken: string;
  policy: StudioPersonalFormPolicy;
  baseNodeIds: string[];
};

export type StudioVersions = {
  versions: StudioVersion[];
  nextBeforeRevision: number | null;
};
export type StudioIssue = { path: string; message: string; nodeId?: string };
export type StudioValidation = {
  valid: boolean;
  issues: StudioIssue[];
  warnings?: StudioIssue[];
  information?: StudioIssue[];
};

export function studioViewsPath(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/studio/views`;
}

export function studioDetailPath(projectId: string, viewKey: string): string {
  return `${studioViewsPath(projectId)}/${encodeURIComponent(viewKey)}`;
}
