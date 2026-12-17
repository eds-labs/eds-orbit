import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  authDb,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  studioProfileDocumentSchema,
  studioProfileViewSchema,
  studioProfileViewKindSchema,
  type StudioProfileView,
} from "../../../../../packages/studio/src/profile.ts";
import {
  salesOrderReferenceKeys,
  salesOrderReferenceOptions,
  salesOrderReferenceProfile,
  type SalesOrderReferenceProfile,
} from "../../../../../packages/studio/src/profile-references.ts";
import type { StudioTableDefinition } from "../../../../../packages/studio/src/table.ts";
import { workspaceOwnerFor } from "../administration/authz.ts";
import type { RouteContext } from "../http/routes.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { DomainError } from "../shared.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { STUDIO_ADMIN } from "../tenancy/permissions.ts";
import { dashboardAccess } from "./dashboard-access.ts";
import { checkedDashboardLayout, projectDashboardLayout } from "./dashboard-projection.ts";
import { studioDesignerEntitled } from "./access.ts";
import {
  contract,
  expectedInput,
  jsonObject,
  projectIdInput,
  requireBusinessProject,
  restoreInput,
  revisionInput,
  versionsInput,
} from "./http.ts";
import {
  applyOrganizationStudioTemplate,
  changeStudioProfile,
  createStudioProfile,
  duplicateStudioProfile,
  exportOrganizationStudioTemplate,
  listOrganizationStudioTemplates,
  listStudioProfileRevisions,
  listStudioProfiles,
  readStudioProfile,
  readStudioProfileMembers,
  readStudioProfilePinnedLayout,
  type ValidateProfileView,
} from "./profile-store.ts";

export type StudioProfileCatalogView = {
  key: string;
  /** Stable table ID for the existing designer when different from its view key. */
  id?: string;
  kind: StudioProfileView["kind"];
  module: string;
  label: { en: string; de: string };
};

type ProfileRegistry = {
  readableCatalog(tx: DbTx, scope: Scope): Promise<StudioProfileCatalogView[]>;
  orderReferenceDefinition(
    tx: DbTx,
    scope: Scope,
    reference?: SalesOrderReferenceProfile,
  ): Promise<{
    order: StudioTableDefinition;
    related: readonly StudioTableDefinition[];
  } | null>;
  validateProfileView: ValidateProfileView;
};

const prefix = "/api/projects/:projectId/studio/profiles";
const profilePath = prefix + "/:profileId";
const templatePath = prefix + "/templates";
const originShape = z.enum(["project", "organization"]);
const profileStatus = z.enum(["draft", "published", "archived"]);
const nameInput = z.string().trim().min(1).max(120);
const personalRole = z.enum(["owner", "editor", "viewer"]);
const revisionShape = z.object({
  revision: z.int(),
  status: profileStatus,
  createdAt: z.iso.datetime(),
  createdBy: z.string(),
  document: studioProfileDocumentSchema,
});
const profileHeadShape = z.object({
  id: z.uuid(),
  revision: z.int(),
  origin: originShape,
  archived: z.boolean(),
  updatedAt: z.iso.datetime(),
});
const profileDetailShape = profileHeadShape.extend({
  draft: revisionShape.nullable(),
  published: revisionShape.nullable(),
});
const profileListShape = z.object({
  profiles: z.array(
    profileHeadShape.extend({
      document: studioProfileDocumentSchema,
      status: profileStatus,
      hasPublication: z.boolean(),
    }),
  ),
  canManage: z.boolean(),
  canManageOrganizationTemplates: z.boolean(),
  references: z
    .array(
      z.object({
        key: z.enum(salesOrderReferenceKeys),
        label: z.object({ de: z.string(), en: z.string() }),
      }),
    )
    .optional(),
});
const catalogShape = z.object({
  views: z.array(
    z.object({
      key: z.string(),
      id: z.string().optional(),
      kind: studioProfileViewKindSchema,
      module: z.string(),
      label: z.object({ en: z.string(), de: z.string() }),
      layoutId: z.uuid().nullable(),
      revisions: z.array(z.object({ revision: z.int(), name: z.string() })),
    }),
  ),
  members: z.array(
    z.object({ id: z.string(), name: z.string(), role: personalRole }),
  ),
  modules: z.array(z.object({ id: z.string() })),
  canManageOrganizationTemplates: z.boolean(),
});
const templateShape = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
});
const documentInput = z.strictObject({ document: studioProfileDocumentSchema });
const createInput = z.union([
  documentInput,
  z.strictObject({
    reference: z.enum(salesOrderReferenceKeys),
    locale: z.enum(["de", "en"]),
    name: nameInput.optional(),
  }),
]);
const draftInput = documentInput.extend({ expectedRevision: revisionInput });
const duplicateInput = expectedInput.extend({ name: nameInput.optional() });
const exportInput = z.strictObject({
  profileId: z.uuid(),
  revision: revisionInput.min(1),
  name: nameInput,
});
const applyInput = z.strictObject({ name: nameInput.optional() });
const candidateInput = z.strictObject({
  viewKey: z.string(),
  kind: studioProfileViewKindSchema,
  layoutId: z.uuid(),
  revision: z.coerce.number().int().positive().max(2147483647),
});

const params = (req: FastifyRequest) =>
  req.params as {
    projectId: string;
    profileId?: string;
    templateId?: string;
  };

const profileId = (req: FastifyRequest) =>
  z.uuid().parse(params(req).profileId);

export function registerStudioProfileAdminRoutes(
  { app, auth, config }: RouteContext,
  {
    readableCatalog,
    validateProfileView,
    orderReferenceDefinition,
  }: ProfileRegistry,
) {
  function withAdmin<T>(
    req: FastifyRequest,
    run: (tx: DbTx, scope: Scope) => Promise<T>,
    organizationOnly = false,
  ) {
    if (config.ORBIT_STUDIO_PROFILES !== "true")
      throw new DomainError("NOT_FOUND", 404);
    return scopeFor(
      auth,
      req,
      projectIdInput.parse(params(req).projectId),
      STUDIO_ADMIN,
    ).then(async (scope) => {
      if (!(await studioDesignerEntitled(scope.workspaceId)))
        throw new DomainError("STUDIO_ENTITLEMENT_REQUIRED", 403);
      if (organizationOnly)
        await workspaceOwnerFor(auth, req, scope.workspaceId);
      return scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await requireBusinessProject(tx, scope);
        return run(tx, scope);
      });
    });
  }

  function canManageTemplates(scope: Scope) {
    return authDb.workspaceMember
      .findFirst({
        where: {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          role: "owner",
        },
        select: { userId: true },
      })
      .then(Boolean);
  }

  app.get(prefix, contract(profileListShape), (req) =>
    withAdmin(req, async (tx, scope) => {
      const profiles = await listStudioProfiles(tx, scope);
      const canManageOrganizationTemplates = await canManageTemplates(scope);
      const orderReference = await orderReferenceDefinition(tx, scope);
      return {
        profiles,
        canManage: true,
        canManageOrganizationTemplates,
        ...(orderReference ? { references: salesOrderReferenceOptions } : {}),
      };
    }),
  );
  app.post(
    prefix,
    { ...contract(profileDetailShape, createInput), bodyLimit: 524288 },
    (req) =>
      withAdmin(req, async (tx, scope) => {
        const input = createInput.parse(req.body);
        if ("document" in input)
          return createStudioProfile(
            tx,
            scope,
            input.document,
            validateProfileView,
          );
        const definitions = await orderReferenceDefinition(
          tx,
          scope,
          input.reference,
        );
        if (!definitions)
          throw new DomainError("STUDIO_PROFILE_VIEW_UNAVAILABLE", 400);
        const document = salesOrderReferenceProfile(
          input.reference,
          input.locale,
          definitions.order,
          input.name,
          definitions.related,
        );
        return createStudioProfile(tx, scope, document, validateProfileView);
      }),
  );

  app.get(prefix + "/catalog", contract(catalogShape), (req) =>
    withAdmin(req, async (tx, scope) => {
      const [catalog, members, modules, canManageOrganizationTemplates] =
        await Promise.all([
          readableCatalog(tx, scope),
          readStudioProfileMembers(scope),
          enabledModules(tx, scope),
          canManageTemplates(scope),
        ]);
      const configured = await tx.studioLayout.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          viewKey: { in: catalog.map(({ key }) => key) },
        },
        select: {
          id: true,
          viewKey: true,
          revisions: {
            where: {
              status: { in: ["published", "archived"] },
              publishedAt: { not: null },
            },
            select: { revision: true, name: true },
            orderBy: { revision: "desc" },
            take: 30,
          },
        },
      });
      const byKey = new Map(configured.map((entry) => [entry.viewKey, entry]));
      return {
        views: catalog.map((entry) => ({
          ...entry,
          layoutId: byKey.get(entry.key)?.id ?? null,
          revisions: byKey.get(entry.key)?.revisions ?? [],
        })),
        members: members.map(({ id, name, role }) => ({ id, name, role })),
        modules: [...modules].sort().map((id) => ({ id })),
        canManageOrganizationTemplates,
      };
    }),
  );

  app.get(
    prefix + "/candidate",
    contract(
      z.object({ layout: jsonObject.nullable() }),
      undefined,
      candidateInput,
    ),
    (req) =>
      withAdmin(req, async (tx, scope) => {
        const entry = studioProfileViewSchema.parse({
          ...candidateInput.parse(req.query),
          source: "revision",
        });
        if (entry.source !== "revision")
          throw new DomainError("NOT_FOUND", 404);
        const stored = await readStudioProfilePinnedLayout(tx, scope, entry);
        if (!stored) throw new DomainError("NOT_FOUND", 404);
        await validateProfileView(tx, scope, entry);
        if (entry.kind === "dashboard" && stored.configuration !== null) {
          const access = await dashboardAccess(tx, scope, config);
          return {
            layout: projectDashboardLayout(
              checkedDashboardLayout(entry.viewKey, stored.configuration, "stored"),
              access.widgetsFor(entry.viewKey),
            ),
          };
        }
        return { layout: stored.configuration };
      }),
  );

  app.get(profilePath, contract(profileDetailShape), (req) =>
    withAdmin(req, (tx, scope) => readStudioProfile(tx, scope, profileId(req))),
  );
  app.get(
    profilePath + "/versions",
    contract(
      z.object({
        versions: z.array(revisionShape),
        nextBeforeRevision: z.int().nullable(),
      }),
      undefined,
      versionsInput,
    ),
    (req) =>
      withAdmin(req, (tx, scope) =>
        listStudioProfileRevisions(
          tx,
          scope,
          profileId(req),
          versionsInput.parse(req.query).beforeRevision,
        ),
      ),
  );
  app.put(
    profilePath + "/draft",
    { ...contract(profileDetailShape, draftInput), bodyLimit: 524288 },
    (req) =>
      withAdmin(req, (tx, scope) => {
        const { expectedRevision, document } = draftInput.parse(req.body);
        return changeStudioProfile(
          tx,
          scope,
          profileId(req),
          expectedRevision,
          { kind: "draft", document },
          validateProfileView,
        );
      }),
  );
  for (const kind of ["publish", "archive"] as const) {
    app.post(
      profilePath + "/" + kind,
      contract(profileDetailShape, expectedInput),
      (req) =>
        withAdmin(req, (tx, scope) =>
          changeStudioProfile(
            tx,
            scope,
            profileId(req),
            expectedInput.parse(req.body).expectedRevision,
            { kind },
            validateProfileView,
          ),
        ),
    );
  }
  app.post(
    profilePath + "/restore",
    contract(profileDetailShape, restoreInput),
    (req) =>
      withAdmin(req, (tx, scope) => {
        const { expectedRevision, revision } = restoreInput.parse(req.body);
        return changeStudioProfile(
          tx,
          scope,
          profileId(req),
          expectedRevision,
          { kind: "restore", revision },
          validateProfileView,
        );
      }),
  );
  app.post(
    profilePath + "/duplicate",
    contract(profileDetailShape, duplicateInput),
    (req) =>
      withAdmin(req, (tx, scope) => {
        const { expectedRevision, name } = duplicateInput.parse(req.body);
        return duplicateStudioProfile(
          tx,
          scope,
          profileId(req),
          expectedRevision,
          name,
          validateProfileView,
        );
      }),
  );

  app.get(
    templatePath,
    contract(z.object({ templates: z.array(templateShape) })),
    (req) =>
      withAdmin(
        req,
        async (tx, scope) => ({
          templates: await listOrganizationStudioTemplates(tx, scope),
        }),
        true,
      ),
  );
  app.post(templatePath, contract(templateShape, exportInput), (req) =>
    withAdmin(
      req,
      (tx, scope) => {
        const { profileId: id, revision, name } = exportInput.parse(req.body);
        return exportOrganizationStudioTemplate(
          tx,
          scope,
          id,
          revision,
          name,
          validateProfileView,
        );
      },
      true,
    ),
  );
  app.post(
    templatePath + "/:templateId/apply",
    contract(profileDetailShape, applyInput),
    (req) =>
      withAdmin(
        req,
        (tx, scope) =>
          applyOrganizationStudioTemplate(
            tx,
            scope,
            z.uuid().parse(params(req).templateId),
            applyInput.parse(req.body).name,
            validateProfileView,
          ),
        true,
      ),
  );
}
