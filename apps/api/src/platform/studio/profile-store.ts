import {
  authDb,
  Prisma,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  studioProfileCandidateSchema,
  studioProfileDocumentSchema,
  type StudioProfileCandidate,
  type StudioProfileDocument,
  type StudioProfileView,
} from "../../../../../packages/studio/src/profile.ts";
import { validateDashboardLayout } from "../../../../../packages/studio/src/dashboard.ts";
import { studioTableLayoutSchema } from "../../../../../packages/studio/src/table.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { audit, DomainError } from "../shared.ts";

const profileLimit = 60;
const historyLimit = 50;
const templateLimit = 60;

type ScopeIds = Pick<Scope, "workspaceId" | "projectId">;
type Origin = StudioProfileCandidate["origin"];
type RevisionPin = Extract<StudioProfileView, { source: "revision" }>;
export type ProfileViewValidation = {
  stored?: boolean;
  previous?: StudioProfileView;
};
export type ValidateProfileView = (
  tx: DbTx,
  scope: Scope,
  view: StudioProfileView,
  context?: ProfileViewValidation,
) => Promise<void | StudioProfileView>;
type ProfileChange =
  | { kind: "draft"; document: StudioProfileDocument }
  | { kind: "publish" }
  | { kind: "restore"; revision: number }
  | { kind: "archive" };

const scopeIds = (scope: ScopeIds) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
});

const revisionFields = {
  revision: true,
  state: true,
  document: true,
  createdAt: true,
  createdBy: true,
} satisfies Prisma.StudioProfileRevisionSelect;
const headFields = {
  id: true,
  origin: true,
  revision: true,
  updatedAt: true,
  archivedAt: true,
  activeDraft: { select: revisionFields },
  activePublication: { select: revisionFields },
} satisfies Prisma.StudioProfileSelect;
type Head = Prisma.StudioProfileGetPayload<{ select: typeof headFields }>;
type Revision = Prisma.StudioProfileRevisionGetPayload<{
  select: typeof revisionFields;
}>;

function readRevision(row: Revision | null, head: Head) {
  if (!row) return null;
  const parsed = studioProfileDocumentSchema.safeParse(row.document);
  if (!parsed.success) return null;
  const status =
    row.state === "draft"
      ? "draft"
      : row.revision === head.activePublication?.revision && !head.archivedAt
        ? "published"
        : "archived";
  return {
    revision: row.revision,
    status,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    document: parsed.data,
  } as const;
}

function readHead(head: Head) {
  return {
    id: head.id,
    revision: head.revision,
    origin:
      head.origin === "organization"
        ? ("organization" as const)
        : ("project" as const),
    archived: head.archivedAt !== null,
    updatedAt: head.updatedAt.toISOString(),
    draft: readRevision(head.activeDraft, head),
    published: readRevision(head.activePublication, head),
  };
}

async function findHead(tx: DbTx, scope: ScopeIds, id: string) {
  const profile = await tx.studioProfile.findFirst({
    where: { ...scopeIds(scope), id },
    select: headFields,
  });
  if (!profile) throw new DomainError("NOT_FOUND", 404);
  return profile;
}

export async function listStudioProfiles(tx: DbTx, scope: Scope) {
  const rows = await tx.studioProfile.findMany({
    where: scopeIds(scope),
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: headFields,
    take: profileLimit,
  });
  return rows.flatMap((row) => {
    const { draft, published, ...head } = readHead(row);
    const latest = draft ?? published;
    return latest
      ? [
          {
            ...head,
            document: latest.document,
            status: head.archived ? ("archived" as const) : latest.status,
            hasPublication: Boolean(published),
          },
        ]
      : [];
  });
}

export async function readStudioProfile(tx: DbTx, scope: Scope, id: string) {
  return readHead(await findHead(tx, scope, id));
}

export async function listStudioProfileRevisions(
  tx: DbTx,
  scope: Scope,
  id: string,
  beforeRevision?: number,
) {
  const head = await findHead(tx, scope, id);
  const rows = await tx.studioProfileRevision.findMany({
    where: {
      ...scopeIds(scope),
      profileId: id,
      ...(beforeRevision ? { revision: { lt: beforeRevision } } : {}),
      OR: [
        { state: "published" },
        ...(head.activeDraft ? [{ revision: head.activeDraft.revision }] : []),
      ],
    },
    orderBy: { revision: "desc" },
    select: revisionFields,
    take: historyLimit + 1,
  });
  return {
    versions: rows.slice(0, historyLimit).flatMap((row) => {
      const version = readRevision(row, head);
      return version ? [version] : [];
    }),
    nextBeforeRevision:
      rows.length > historyLimit ? rows.at(historyLimit - 1)!.revision : null,
  };
}

export async function readStudioProfileRuntimeCandidates(
  tx: DbTx,
  scope: ScopeIds,
  view?: Pick<StudioProfileView, "kind" | "viewKey">,
): Promise<StudioProfileCandidate[]> {
  // Read only active publications and project the requested view from JSON,
  // while keeping the parent policy and assignment metadata. No stateful cache.
  const projectedDocument = view
    ? Prisma.sql`CASE WHEN jsonb_typeof(r."document"->'views') = 'array'
        THEN jsonb_set(r."document", '{views}', COALESCE((
          SELECT jsonb_agg(entry)
            FROM jsonb_array_elements(r."document"->'views') AS entry
           WHERE entry->>'viewKey' = ${view.viewKey} AND entry->>'kind' = ${view.kind}
        ), '[]'::jsonb)) ELSE r."document" END`
    : Prisma.sql`r."document"`;
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT p."id", p."origin", r."revision", ${projectedDocument} AS "document"
      FROM "StudioProfile" AS p
      JOIN "StudioProfileRevision" AS r
        ON r."workspaceId" = p."workspaceId" AND r."projectId" = p."projectId"
       AND r."profileId" = p."id" AND r."revision" = p."publishedRevision"
     WHERE p."workspaceId" = ${scope.workspaceId}::uuid
       AND p."projectId" = ${scope.projectId}::uuid
       AND p."archivedAt" IS NULL AND r."state" = 'published'
     ORDER BY p."id"
     LIMIT ${profileLimit}`;
  return rows.flatMap((row) => {
    const candidate = studioProfileCandidateSchema.safeParse(row);
    return candidate.success ? [candidate.data] : [];
  });
}

export async function readStudioProfilePinnedLayout(
  tx: DbTx,
  scope: ScopeIds,
  entry: RevisionPin,
) {
  return tx.studioLayoutRevision.findFirst({
    where: {
      ...scopeIds(scope),
      layoutId: entry.layoutId,
      revision: entry.revision,
      status: { in: ["published", "archived"] },
      publishedAt: { not: null },
      layout: { viewKey: entry.viewKey },
    },
    select: { layoutId: true, revision: true, configuration: true },
  });
}

export async function readStudioProfileMembers(
  scope: ScopeIds,
  userIds?: readonly string[],
) {
  const where = {
    banned: false,
    ...(userIds ? { id: { in: [...userIds] } } : {}),
    OR: [
      { projectMemberships: { some: scopeIds(scope) } },
      {
        memberships: {
          some: { workspaceId: scope.workspaceId, role: "owner" },
        },
      },
    ],
  } satisfies Prisma.UserWhereInput;
  const users = await authDb.user.findMany({
    where,
    take: userIds?.length ?? 500,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      memberships: {
        where: { workspaceId: scope.workspaceId, role: "owner" },
        select: { role: true },
      },
      projectMemberships: {
        where: scopeIds(scope),
        select: {
          role: true,
          moduleRoles: { select: { moduleId: true, role: true } },
        },
      },
    },
  });
  return users.flatMap((user) => {
    const row = user.projectMemberships[0];
    const role = user.memberships.length ? "owner" : row?.role;
    if (role !== "owner" && role !== "editor" && role !== "viewer") return [];
    const moduleRoles = Object.fromEntries(
      (row?.moduleRoles ?? []).flatMap((entry) =>
        entry.role === "editor" ||
        entry.role === "viewer" ||
        entry.role === "none"
          ? [[entry.moduleId, entry.role] as const]
          : [],
      ),
    );
    return [{ id: user.id, name: user.name, role, moduleRoles }];
  });
}

function requireCurrentRevision(head: Head, expectedRevision: number) {
  if (head.revision !== expectedRevision)
    throw new DomainError("STUDIO_PROFILE_REVISION_CONFLICT", 409);
}

async function validateDocument(
  tx: DbTx,
  scope: Scope,
  document: StudioProfileDocument,
  origin: Origin,
  validateView: ValidateProfileView,
  previous?: StudioProfileDocument,
  stored = false,
) {
  if (Buffer.byteLength(JSON.stringify(document), "utf8") > 262144)
    throw new DomainError("STUDIO_PROFILE_TOO_LARGE", 400);

  if (
    origin === "organization" &&
    (document.selectable ||
      document.defaultForProject ||
      document.assignments.userIds.length ||
      document.assignments.roles.length ||
      document.views.some(({ source }) => source === "revision"))
  )
    throw new DomainError(
      "STUDIO_PROFILE_ORGANIZATION_ASSIGNMENT_INVALID",
      400,
    );

  if (document.assignments.userIds.length) {
    const members = await readStudioProfileMembers(
      scope,
      document.assignments.userIds,
    );
    if (members.length !== document.assignments.userIds.length)
      throw new DomainError("STUDIO_PROFILE_MEMBER_INVALID", 400);
  }
  if (document.assignments.roles.some(({ module }) => module)) {
    const modules = await enabledModules(tx, scope);
    if (
      document.assignments.roles.some(
        ({ module }) => module && !modules.has(module),
      )
    )
      throw new DomainError("STUDIO_PROFILE_ROLE_INVALID", 400);
  }
  const previousViews = new Map(previous?.views.map((view) => [view.viewKey, view]));
  const views: StudioProfileView[] = [];
  for (const entry of document.views) {
    const checked = await validateView(tx, scope, entry, {
      stored,
      previous: previousViews.get(entry.viewKey),
    }) ?? entry;
    if (
      checked.source === "revision" &&
      !(await readStudioProfilePinnedLayout(tx, scope, checked))
    )
      throw new DomainError("STUDIO_PROFILE_LAYOUT_REFERENCE_INVALID", 400);
    if (origin === "organization") assertPortableEntry(checked);
    views.push(checked);
  }
  const normalized = { ...document, views };
  if (Buffer.byteLength(JSON.stringify(normalized), "utf8") > 262144)
    throw new DomainError("STUDIO_PROFILE_TOO_LARGE", 400);
  return normalized;
}

function rolesOverlap(
  newRoles: StudioProfileDocument["assignments"]["roles"],
  oldRoles: StudioProfileDocument["assignments"]["roles"],
) {
  // Membership may change after publication. Require distinct priorities
  // whenever two rules can coexist under the project and module-role model.
  return newRoles.some((left) =>
    oldRoles.some((right) => {
      if (left.module === right.module) return left.role === right.role;
      if (left.role === "owner" || right.role === "owner")
        return left.role === right.role;
      return true;
    }),
  );
}

async function checkPublicationConflicts(
  tx: DbTx,
  scope: Scope,
  id: string,
  origin: Origin,
  document: StudioProfileDocument,
) {
  const candidates = await readStudioProfileRuntimeCandidates(tx, scope);
  for (const candidate of candidates) {
    if (candidate.id === id || candidate.origin !== origin) continue;
    const existing = candidate.document;
    if (
      origin === "project" &&
      document.defaultForProject &&
      existing.defaultForProject
    )
      throw new DomainError("STUDIO_PROFILE_DEFAULT_CONFLICT", 409);
    if (
      document.priority !== existing.priority ||
      !document.views.some(({ viewKey }) =>
        existing.views.some((view) => view.viewKey === viewKey),
      )
    )
      continue;
    const conflicts =
      origin === "organization" ||
      document.assignments.userIds.some((userId) =>
        existing.assignments.userIds.includes(userId),
      ) ||
      rolesOverlap(document.assignments.roles, existing.assignments.roles);
    if (conflicts)
      throw new DomainError("STUDIO_PROFILE_ASSIGNMENT_CONFLICT", 409);
  }
}

async function writeRevision(
  tx: DbTx,
  scope: Scope,
  id: string,
  revision: number,
  state: "draft" | "published",
  document: StudioProfileDocument,
) {
  await tx.studioProfileRevision.create({
    data: {
      ...scopeIds(scope),
      profileId: id,
      revision,
      state,
      document: document as Prisma.InputJsonValue,
      createdBy: scope.userId,
    },
  });
  const pins = document.views.flatMap((view) =>
    view.source === "revision"
      ? [
          {
            ...scopeIds(scope),
            profileId: id,
            profileRevision: revision,
            viewKey: view.viewKey,
            layoutId: view.layoutId,
            layoutRevision: view.revision,
          },
        ]
      : [],
  );
  if (pins.length)
    await tx.studioProfileLayoutReference.createMany({ data: pins });
}

export async function createStudioProfile(
  tx: DbTx,
  scope: Scope,
  document: StudioProfileDocument,
  validateView: ValidateProfileView,
  origin: Origin = "project",
) {
  if (
    (await tx.studioProfile.count({ where: scopeIds(scope) })) >= profileLimit
  )
    throw new DomainError("STUDIO_PROFILE_LIMIT", 409);
  const normalized = await validateDocument(tx, scope, document, origin, validateView);
  const { id } = await tx.studioProfile.create({
    data: { ...scopeIds(scope), revision: 1, origin, createdBy: scope.userId },
    select: { id: true },
  });
  await writeRevision(tx, scope, id, 1, "draft", normalized);
  await tx.studioProfile.update({
    where: { id },
    data: { draftRevision: 1 },
  });
  await audit(tx, scope, "studio.profile.create", id, { revision: 1, origin });
  return readStudioProfile(tx, scope, id);
}

export async function changeStudioProfile(
  tx: DbTx,
  scope: Scope,
  id: string,
  expectedRevision: number,
  change: ProfileChange,
  validateView: ValidateProfileView,
) {
  const head = await findHead(tx, scope, id);
  requireCurrentRevision(head, expectedRevision);
  const { origin, draft, published, archived } = readHead(head);
  const revision = head.revision + 1;
  if (archived && change.kind !== "restore")
    throw new DomainError("STUDIO_PROFILE_ARCHIVED", 409);
  if (change.kind === "archive") {
    await tx.studioProfile.update({
      where: { id },
      data: { revision, archivedAt: new Date(), updatedAt: new Date() },
    });
  } else {
    let document: StudioProfileDocument;
    if (change.kind === "draft") {
      document = change.document;
    } else if (change.kind === "restore") {
      const target = await tx.studioProfileRevision.findFirst({
        where: {
          ...scopeIds(scope),
          profileId: id,
          revision: change.revision,
          state: "published",
        },
        select: revisionFields,
      });
      const stored = readRevision(target, head);
      if (!stored) throw new DomainError("NOT_FOUND", 404);
      document = stored.document;
    } else {
      if (!draft) throw new DomainError("STUDIO_PROFILE_DRAFT_REQUIRED", 409);
      document = draft.document;
    }
    document = await validateDocument(
      tx, scope, document, origin, validateView,
      draft?.document ?? published?.document,
      change.kind !== "draft",
    );
    const state = change.kind === "draft" ? "draft" : "published";
    if (state === "published") {
      await checkPublicationConflicts(tx, scope, id, origin, document);
    }
    await writeRevision(tx, scope, id, revision, state, document);
    await tx.studioProfile.update({
      where: { id },
      data: {
        revision,
        updatedAt: new Date(),
        ...(state === "draft"
          ? { draftRevision: revision }
          : {
              publishedRevision: revision,
              draftRevision: null,
              archivedAt: null,
            }),
      },
    });
  }
  await audit(tx, scope, "studio.profile." + change.kind, id, {
    revision,
    ...(change.kind === "restore" ? { restoredFrom: change.revision } : {}),
  });
  return readStudioProfile(tx, scope, id);
}

export async function duplicateStudioProfile(
  tx: DbTx,
  scope: Scope,
  id: string,
  expectedRevision: number,
  name: string | undefined,
  validateView: ValidateProfileView,
) {
  const head = await findHead(tx, scope, id);
  requireCurrentRevision(head, expectedRevision);
  const { draft, published, origin } = readHead(head);
  const source = draft ?? published;
  if (!source) throw new DomainError("NOT_FOUND", 404);
  const document = {
    ...source.document,
    name: name ?? source.document.name.slice(0, 110) + " (copy)",
    assignments: { userIds: [], roles: [] },
    defaultForProject: false,
    selectable: false,
  };
  return createStudioProfile(tx, scope, document, validateView, origin);
}

const recordShape = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

function assertPortableEntry(view: StudioProfileView) {
  if (view.source !== "configuration") return;
  if (view.kind === "table") {
    const parsed = studioTableLayoutSchema.safeParse(view.configuration);
    if (
      !parsed.success ||
      parsed.data.filters.some((filter) => filter.value !== undefined)
    )
      throw new DomainError("STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT", 400);
    return;
  }
  if (view.kind === "dashboard") {
    const parsed = validateDashboardLayout(view.viewKey, view.configuration);
    if (!parsed.ok) throw new DomainError("STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT", 400);
    return;
  }
  const visit = (nodes: unknown): void => {
    if (!Array.isArray(nodes))
      throw new DomainError("STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT", 400);
    for (const node of nodes) {
      if (!recordShape(node) || "rule" in node || "props" in node)
        throw new DomainError("STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT", 400);
      if ("children" in node) visit(node.children);
    }
  };
  visit(view.configuration.nodes);
}

function anonymizePortableEntry(view: StudioProfileView): StudioProfileView {
  if (view.source !== "configuration") return view;
  if (view.kind === "table") {
    const layout = studioTableLayoutSchema.parse(view.configuration);
    return {
      ...view,
      configuration: {
        ...layout,
        columns: layout.columns.map(
          ({ label: _localLabel, ...column }) => column,
        ),
      },
    };
  }
  if (view.kind === "dashboard") {
    const validated = validateDashboardLayout(view.viewKey, view.configuration);
    if (!validated.ok) throw new DomainError("STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT", 400);
    const { layout } = validated;
    return {
      ...view,
      configuration: {
        ...layout,
        filters: {},
        sections: layout.sections.map((section, index) => ({
          ...section,
          title: section.title ? "Section " + (index + 1) : "",
          widgets: section.widgets.map(({ config, ...widget }) => {
            const { title: _title, description: _description, ...registeredOptions } = config;
            return { ...widget, config: registeredOptions };
          }),
        })),
      },
    };
  }
  const cleanNodes = (input: unknown): unknown => {
    if (!Array.isArray(input)) return input;
    return input.map((node: Record<string, unknown>, index) => {
      const {
        title,
        label: _localLabel,
        description: _localDescription,
        helpText: _localHelp,
        children,
        ...structural
      } = node;
      return {
        ...structural,
        ...(title === undefined ? {} : { title: "Section " + (index + 1) }),
        ...(children === undefined ? {} : { children: cleanNodes(children) }),
      };
    });
  };
  return {
    ...view,
    configuration: {
      ...view.configuration,
      nodes: cleanNodes(view.configuration.nodes),
    },
  };
}

export async function listOrganizationStudioTemplates(tx: DbTx, scope: Scope) {
  const templates = await tx.studioOrganizationTemplate.findMany({
    where: { workspaceId: scope.workspaceId },
    select: { id: true, name: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: templateLimit,
  });
  return templates.map(({ createdAt, ...metadata }) => ({
    ...metadata,
    createdAt: createdAt.toISOString(),
  }));
}

export async function exportOrganizationStudioTemplate(
  tx: DbTx,
  scope: Scope,
  id: string,
  revision: number,
  name: string,
  validateView: ValidateProfileView,
) {
  // Organization template quota spans projects. Acquire this lock after the
  // ordinary project lock. Template operations never acquire a second project lock.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"studio-template:" + scope.workspaceId},0))`;
  if (
    (await tx.studioOrganizationTemplate.count({
      where: { workspaceId: scope.workspaceId },
    })) >= templateLimit
  )
    throw new DomainError("STUDIO_PROFILE_TEMPLATE_LIMIT", 409);
  const head = await findHead(tx, scope, id);
  const stored = await tx.studioProfileRevision.findFirst({
    where: { ...scopeIds(scope), profileId: id, revision, state: "published" },
    select: revisionFields,
  });
  const released = readRevision(stored, head);
  if (!released) throw new DomainError("NOT_FOUND", 404);
  const views: StudioProfileView[] = [];
  for (const view of released.document.views) {
    let portable = view;
    if (view.source === "revision") {
      const source = await readStudioProfilePinnedLayout(tx, scope, view);
      if (!source)
        throw new DomainError("STUDIO_PROFILE_LAYOUT_REFERENCE_INVALID", 400);
      portable =
        source.configuration === null
          ? {
              viewKey: view.viewKey,
              kind: view.kind,
              policy: view.policy,
              source: "standard",
            }
          : {
              viewKey: view.viewKey,
              kind: view.kind,
              policy: view.policy,
              source: "configuration",
              configuration: source.configuration as Record<string, unknown>,
            };
    }
    await validateView(tx, scope, portable);
    assertPortableEntry(portable);
    views.push(anonymizePortableEntry(portable));
  }
  const document = studioProfileDocumentSchema.parse({
    ...released.document,
    name,
    description: "",
    assignments: { userIds: [], roles: [] },
    selectable: false,
    defaultForProject: false,
    views,
  });
  for (const entry of document.views) await validateView(tx, scope, entry);
  const row = await tx.studioOrganizationTemplate.create({
    data: {
      workspaceId: scope.workspaceId,
      createdBy: scope.userId,
      name,
      document: document as Prisma.InputJsonValue,
    },
    select: { id: true, name: true, createdAt: true },
  });
  await audit(tx, scope, "studio.profile.template_export", row.id, {
    profileId: id,
    profileRevision: revision,
  });
  return { ...row, createdAt: row.createdAt.toISOString() };
}

export async function applyOrganizationStudioTemplate(
  tx: DbTx,
  scope: Scope,
  id: string,
  name: string | undefined,
  validateView: ValidateProfileView,
) {
  const row = await tx.studioOrganizationTemplate.findFirst({
    where: { id, workspaceId: scope.workspaceId },
    select: { document: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const profile = studioProfileDocumentSchema.safeParse(row.document);
  if (!profile.success)
    throw new DomainError("STUDIO_PROFILE_TEMPLATE_INVALID", 400);
  const draft = await createStudioProfile(
    tx,
    scope,
    {
      ...profile.data,
      name: name ?? profile.data.name,
    },
    validateView,
    "organization",
  );
  await audit(tx, scope, "studio.profile.template_apply", draft.id, {
    templateId: id,
  });
  return draft;
}
