import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  validateStudioLayout,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import { audit, DomainError } from "../shared.ts";

const versionPageSize = 50;

type LayoutScope = Pick<Scope, "workspaceId" | "projectId">;
type VersionedLayout = { schemaVersion: number };
type LayoutMode = "draft" | "publish" | "stored";
type LayoutIssue = { path: string; message: string };

export type StudioLayoutContract<Layout extends VersionedLayout> = Pick<
  StudioView,
  "key" | "module" | "entity" | "label"
> & {
  standardLayout: Layout;
  validate(
    input: unknown,
    mode: LayoutMode,
  ):
    | { ok: true; layout: Layout }
    | { ok: false; issues: readonly LayoutIssue[] };
};

export function formStudioLayout(view: StudioView) {
  return {
    key: view.key,
    module: view.module,
    entity: view.entity,
    label: view.label,
    standardLayout: view.standardLayout,
    validate: (input, mode) =>
      validateStudioLayout(view, input, mode === "draft" ? mode : "publish"),
  } satisfies StudioLayoutContract<StudioView["standardLayout"]>;
}

function scopeKey(scope: LayoutScope) {
  return { workspaceId: scope.workspaceId, projectId: scope.projectId };
}

function layoutWhere(scope: LayoutScope, view: { key: string }) {
  return {
    workspaceId_projectId_viewKey: { ...scopeKey(scope), viewKey: view.key },
  };
}

const summaryFields = {
  revision: true,
  status: true,
  name: true,
  schemaVersion: true,
  createdBy: true,
  createdAt: true,
  updatedBy: true,
  updatedAt: true,
  publishedBy: true,
  publishedAt: true,
} satisfies Prisma.StudioLayoutRevisionSelect;

function validated<Layout extends VersionedLayout>(
  view: StudioLayoutContract<Layout>,
  input: unknown,
  mode: LayoutMode,
) {
  const result = view.validate(input, mode);
  if (!result.ok) {
    throw new StudioLayoutError(result.issues);
  }
  return result.layout;
}

export class StudioLayoutError extends DomainError {
  constructor(issues: readonly LayoutIssue[]) {
    super("STUDIO_LAYOUT_INVALID", 400);
    this.detail = { issues };
  }

  readonly detail: { issues: readonly LayoutIssue[] };
}

function readRevision<Layout extends VersionedLayout>(
  view: StudioLayoutContract<Layout>,
  row:
    | Prisma.StudioLayoutRevisionGetPayload<{
        select: typeof summaryFields & { configuration: true };
      }>
    | undefined,
) {
  if (!row) return null;
  const { configuration, ...metadata } = row;
  const result =
    configuration === null
      ? null
      : view.validate(
          configuration,
          row.status === "draft" ? "draft" : "stored",
        );
  return {
    ...metadata,
    compatible: result?.ok !== false,
    layout: result?.ok ? result.layout : null,
  };
}

export async function readStudioLayout<Layout extends VersionedLayout>(
  tx: DbTx,
  scope: LayoutScope,
  view: StudioLayoutContract<Layout>,
) {
  const head = await tx.studioLayout.findUnique({
    where: layoutWhere(scope, view),
    select: {
      id: true,
      revision: true,
      revisions: {
        where: { status: { in: ["draft", "published"] } },
        select: { ...summaryFields, configuration: true },
      },
    },
  });
  return {
    layoutId: head?.id ?? null,
    revision: head?.revision ?? 0,
    draft: readRevision(
      view,
      head?.revisions.find((row) => row.status === "draft"),
    ),
    published: readRevision(
      view,
      head?.revisions.find((row) => row.status === "published"),
    ),
  };
}

export async function readActiveStudioLayout<Layout extends VersionedLayout>(
  tx: DbTx,
  scope: LayoutScope,
  view: StudioLayoutContract<Layout>,
) {
  const row = await tx.studioLayoutRevision.findFirst({
    where: {
      ...scopeKey(scope),
      status: "published",
      layout: { viewKey: view.key },
    },
    select: { configuration: true, layoutId: true, revision: true },
  });
  if (row?.configuration) {
    const result = view.validate(row.configuration, "stored");
    if (result.ok)
      return { layout: result.layout, source: "published" as const, layoutId: row.layoutId, layoutRevision: row.revision, incompatible: false };
  }
  return { layout: view.standardLayout, source: "standard" as const, layoutId: null, layoutRevision: null, incompatible: Boolean(row?.configuration) };
}

export async function readStudioVersions(
  tx: DbTx,
  scope: LayoutScope,
  view: { key: string },
  beforeRevision?: number,
) {
  const revisions = await tx.studioLayoutRevision.findMany({
    where: {
      ...scopeKey(scope),
      layout: { viewKey: view.key },
      status: { in: ["published", "archived"] },
      ...(beforeRevision === undefined
        ? {}
        : { revision: { lt: beforeRevision } }),
    },
    select: summaryFields,
    orderBy: { revision: "desc" },
    take: versionPageSize + 1,
  });
  const versions = revisions.slice(0, versionPageSize);
  return {
    versions,
    nextBeforeRevision:
      revisions.length > versionPageSize ? versions.at(-1)!.revision : null,
  };
}

type Change =
  | { kind: "save_draft"; layout: unknown; name?: string }
  | { kind: "publish" }
  | { kind: "restore"; revision: number }
  | { kind: "restore_standard" };

async function changeContent<Layout extends VersionedLayout>(
  tx: DbTx,
  scope: Scope,
  view: StudioLayoutContract<Layout>,
  layoutId: string | undefined,
  change: Change,
) {
  if (change.kind === "restore_standard") {
    return { layout: null, name: view.label.en };
  }
  const target = layoutId
    ? await tx.studioLayoutRevision.findFirst({
        where: {
          ...scopeKey(scope),
          layoutId,
          ...(change.kind === "restore"
            ? {
                status: { in: ["published", "archived"] },
                revision: change.revision,
              }
            : { status: "draft" }),
        },
        select: {
          configuration: true,
          name: true,
          createdBy: true,
          createdAt: true,
        },
      })
    : null;
  if (change.kind === "save_draft") {
    return {
      layout: validated(view, change.layout, "draft"),
      name: change.name ?? target?.name ?? view.label.en,
      author: target,
    };
  }
  if (!target)
    throw new DomainError(
      change.kind === "publish"
        ? "STUDIO_DRAFT_MISSING"
        : "STUDIO_VERSION_NOT_FOUND",
      change.kind === "publish" ? 409 : 404,
    );
  const restoring = change.kind === "restore";
  const layout =
    target.configuration === null
      ? null
      : validated(
          view,
          restoring
            ? validated(view, target.configuration, "stored")
            : target.configuration,
          "publish",
        );
  return {
    layout,
    name: target.name,
    author: restoring ? null : target,
  };
}

/** Runs inside the existing project writer lock. The expected revision catches stale clients. */
export async function changeStudioLayout<Layout extends VersionedLayout>(
  tx: DbTx,
  scope: Scope,
  view: StudioLayoutContract<Layout>,
  expectedRevision: number,
  change: Change,
) {
  const where = layoutWhere(scope, view);
  const current = await tx.studioLayout.findUnique({
    where,
    select: { id: true, revision: true },
  });
  if ((current?.revision ?? 0) !== expectedRevision)
    throw new DomainError("STUDIO_REVISION_CONFLICT", 409);
  const content = await changeContent(tx, scope, view, current?.id, change);
  const revision = expectedRevision + 1;
  const location = scopeKey(scope);
  const { id: layoutId } = current
    ? await tx.studioLayout.update({
        where,
        data: { revision },
        select: { id: true },
      })
    : await tx.studioLayout.create({
        data: {
          ...location,
          module: view.module,
          entity: view.entity,
          viewKey: view.key,
          revision,
        },
        select: { id: true },
      });
  const isDraft = change.kind === "save_draft";
  const revisionScope = { ...location, layoutId };
  await tx.studioLayoutRevision.deleteMany({
    where: { ...revisionScope, status: "draft" },
  });
  if (!isDraft) {
    await tx.studioLayoutRevision.updateMany({
      where: { ...revisionScope, status: "published" },
      data: { status: "archived" },
    });
  }
  await tx.studioLayoutRevision.create({
    data: {
      ...revisionScope,
      revision,
      status: isDraft ? "draft" : "published",
      name: content.name,
      schemaVersion: (content.layout ?? view.standardLayout).schemaVersion,
      configuration:
        content.layout === null
          ? Prisma.DbNull
          : (content.layout as Prisma.InputJsonValue),
      createdBy: content.author?.createdBy ?? scope.userId,
      ...(content.author ? { createdAt: content.author.createdAt } : {}),
      updatedBy: scope.userId,
      ...(isDraft
        ? {}
        : { publishedBy: scope.userId, publishedAt: new Date() }),
    },
  });
  await audit(tx, scope, `studio.${change.kind}`, layoutId, {
    viewKey: view.key,
    revision,
    ...(change.kind === "restore" ? { sourceRevision: change.revision } : {}),
  });
  return readStudioLayout(tx, scope, view);
}
