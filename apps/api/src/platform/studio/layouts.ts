import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  validateStudioLayout,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import { audit, DomainError } from "../shared.ts";

const versionPageSize = 50;

type LayoutScope = Pick<Scope, "workspaceId" | "projectId">;

function scopeKey(scope: LayoutScope) {
  return { workspaceId: scope.workspaceId, projectId: scope.projectId };
}

function layoutWhere(scope: LayoutScope, view: StudioView) {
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

function validated(
  view: StudioView,
  input: unknown,
  mode: "draft" | "publish",
) {
  const result = validateStudioLayout(view, input, mode);
  if (!result.ok) {
    throw new StudioLayoutError(result.issues);
  }
  return result.layout;
}

class StudioLayoutError extends DomainError {
  constructor(issues: { path: string; message: string }[]) {
    super("STUDIO_LAYOUT_INVALID", 400);
    this.detail = { issues };
  }

  readonly detail: { issues: { path: string; message: string }[] };
}

function readRevision(
  view: StudioView,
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
      : validateStudioLayout(
          view,
          configuration,
          row.status === "draft" ? "draft" : "publish",
        );
  return {
    ...metadata,
    compatible: result?.ok !== false,
    layout: result?.ok ? result.layout : null,
  };
}

export async function readStudioLayout(
  tx: DbTx,
  scope: LayoutScope,
  view: StudioView,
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

export async function readActiveStudioLayout(
  tx: DbTx,
  scope: LayoutScope,
  view: StudioView,
) {
  const row = await tx.studioLayoutRevision.findFirst({
    where: {
      ...scopeKey(scope),
      status: "published",
      layout: { viewKey: view.key },
    },
    select: { configuration: true },
  });
  if (row?.configuration) {
    const result = validateStudioLayout(view, row.configuration, "publish");
    if (result.ok)
      return { layout: result.layout, source: "published" as const };
  }
  return { layout: view.standardLayout, source: "standard" as const };
}

export async function readStudioVersions(
  tx: DbTx,
  scope: LayoutScope,
  view: StudioView,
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

async function changeContent(
  tx: DbTx,
  scope: Scope,
  view: StudioView,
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
  return {
    layout:
      target.configuration === null
        ? null
        : validated(view, target.configuration, "publish"),
    name: target.name,
    author: change.kind === "publish" ? target : null,
  };
}

/** Runs inside the existing project writer lock. The expected revision catches stale clients. */
export async function changeStudioLayout(
  tx: DbTx,
  scope: Scope,
  view: StudioView,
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
