import { randomUUID } from "node:crypto";
import type {
  FastifyInstance,
  FastifyRequest,
  RouteShorthandOptions,
} from "fastify";
import { z } from "zod";
import type { Config } from "../../../../../packages/config/src/index.ts";
import { erpTargets } from "../../../../../packages/module-contracts/src/erp-navigation.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredPermission } from "../modules/contributions.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { DomainError } from "../shared.ts";
import { scopeFor, type Auth } from "../tenancy/auth.ts";
import { effectiveRole } from "../tenancy/module-roles.ts";
import { can } from "../tenancy/permissions.ts";
import { userScoped } from "../tenancy/scope.ts";

const path = "/api/projects/:projectId/erp-favorites";
const listId = "erp.favorites";
const maxItems = 100;
const pathParams = z.strictObject({ projectId: z.uuid() });
const targetId = z.string().regex(/^[a-z][a-z0-9._-]{0,119}$/);
const label = z.string().trim().min(1).max(100).nullable();
const revision = z.int().nonnegative();
const id = z.uuid();
const item = z.strictObject({ id, targetId, label });
const stored = z.strictObject({
  revision,
  updatedAt: z.iso.datetime().nullable(),
  items: z.array(item).max(maxItems),
});
const response = stored.extend({
  items: z.array(item.extend({ available: z.boolean() })).max(maxItems),
  availableTargetIds: z.array(targetId),
});
const mutation = z.discriminatedUnion("action", [
  z.strictObject({ revision, action: z.literal("add"), targetId }),
  z.strictObject({ revision, action: z.literal("rename"), id, label }),
  z.strictObject({ revision, action: z.literal("remove"), id }),
  z.strictObject({
    revision,
    action: z.literal("reorder"),
    ids: z.array(id).max(maxItems),
  }),
]);

type StoredFavorites = z.infer<typeof stored>;
type Favorite = z.infer<typeof item>;
type Mutation = z.infer<typeof mutation>;
const empty: StoredFavorites = { revision: 0, updatedAt: null, items: [] };
const targets = new Map<string, (typeof erpTargets)[number]>(
  erpTargets.map((target) => [target.id, target]),
);

function routeOptions(body?: typeof mutation): RouteShorthandOptions {
  function jsonSchema(schema: z.ZodType, io: "input" | "output") {
    const { $schema, ...contract } = z.toJSONSchema(schema, {
      target: "draft-7",
      io,
    });
    return contract;
  }
  return {
    config: { openApiResponse: "declared" },
    ...(body && { bodyLimit: 16_384 }),
    schema: {
      ...(body && { body: jsonSchema(body, "input") }),
      response: { 200: jsonSchema(response, "output") },
    },
    // Parse the strict request after the caller's project access was checked.
    validatorCompiler: () => (value) => ({ value }),
  };
}

type ErpFeatureConfig = Pick<Config, "ORBIT_SALES_DISPATCH_WORKSPACE"> & Partial<Pick<Config, "ORBIT_SALES_ORDER_REVIEW" | "ORBIT_ERP_WORKFLOWS" | "ORBIT_COMMERCE_CHANNEL_CONTENT" | "ORBIT_COMMERCE_CHANNEL_PRICING" | "ORBIT_COMMERCE_CHANNEL_STOCK" | "ORBIT_COMMERCE_ORDER_IMPORT" | "ORBIT_COMMERCE_ORDER_LIFECYCLE">>;

export function availableErpTargets(
  scope: Scope,
  modules: ReadonlySet<string>,
  config?: ErpFeatureConfig,
) {
  const features: Readonly<Record<string, boolean>> = {
    salesOrderReview: config?.ORBIT_SALES_ORDER_REVIEW === "true",
    erpWorkflows: config?.ORBIT_ERP_WORKFLOWS === "true",
    dispatchWorkspace: config?.ORBIT_SALES_DISPATCH_WORKSPACE === "true",
    commerceChannelStock: config?.ORBIT_COMMERCE_CHANNEL_STOCK === "true",
    commerceChannelPricing: config?.ORBIT_COMMERCE_CHANNEL_PRICING === "true",
    commerceOrderImport: config?.ORBIT_COMMERCE_ORDER_IMPORT === "true" && config.ORBIT_SALES_ORDER_REVIEW === "true",
    commerceOrderLifecycle: config?.ORBIT_COMMERCE_ORDER_IMPORT === "true" && config.ORBIT_COMMERCE_ORDER_LIFECYCLE === "true" && config.ORBIT_SALES_ORDER_REVIEW === "true",
    commerceChannelContent: config?.ORBIT_COMMERCE_CHANNEL_CONTENT === "true",
  };
  const available = new Set<string>(
    erpTargets
      .filter(({ requirements, feature }) =>
        (!feature || features[feature]) && requirements.every(({ moduleId, permission }) => {
          if (!modules.has(moduleId)) return false;
          const role = effectiveRole(scope, moduleId);
          if (role === "none") return false;
          const required = registeredPermission(permission);
          return Boolean(required && can({ role }, required));
        }),
      )
      .map(({ id }) => id),
  );
  // The shared project profile alone does not make a project an ERP workspace.
  if (available.size === 1) available.delete("general-settings");
  return available;
}

function projectFavorites(
  current: StoredFavorites,
  available: ReadonlySet<string>,
): z.infer<typeof response> {
  return {
    ...current,
    availableTargetIds: [...available],
    items: current.items.map((favorite) => ({
      ...favorite,
      available:
        available.has(favorite.targetId) &&
        targets.get(favorite.targetId)?.pinnable === true,
    })),
  };
}

function applyMutation(
  current: StoredFavorites,
  input: Mutation,
  available: ReadonlySet<string>,
): Favorite[] {
  const { items } = current;
  if (input.action === "add") {
    if (!targets.get(input.targetId)?.pinnable)
      throw new DomainError("ERP_FAVORITE_TARGET_NOT_FOUND", 404);
    if (!available.has(input.targetId))
      throw new DomainError("ERP_FAVORITE_TARGET_UNAVAILABLE", 403);
    // Retrying an add after a lost response must not create another favorite.
    if (items.some(({ targetId }) => targetId === input.targetId)) return items;
  }
  if (current.revision !== input.revision)
    throw new DomainError("ERP_FAVORITES_CONFLICT", 409);

  switch (input.action) {
    case "add":
      if (items.length >= maxItems)
        throw new DomainError("ERP_FAVORITES_LIMIT", 409);
      return [
        ...items,
        { id: randomUUID(), targetId: input.targetId, label: null },
      ];
    case "reorder": {
      if (
        input.ids.length !== items.length ||
        new Set(input.ids).size !== items.length
      )
        throw new DomainError("ERP_FAVORITES_ORDER_INVALID", 400);
      const byId = new Map(items.map((entry) => [entry.id, entry]));
      return input.ids.map((id) => {
        const favorite = byId.get(id);
        if (!favorite) throw new DomainError("ERP_FAVORITE_NOT_FOUND", 404);
        return favorite;
      });
    }
    case "rename":
    case "remove": {
      const owned = items.find(({ id }) => id === input.id);
      if (!owned) throw new DomainError("ERP_FAVORITE_NOT_FOUND", 404);
      if (input.action === "remove")
        return items.filter((entry) => entry !== owned);
      return items.map((entry) =>
        entry === owned ? { ...entry, label: input.label } : entry,
      );
    }
  }
}

export function registerErpFavoriteRoutes(app: FastifyInstance, auth: Auth, config?: ErpFeatureConfig) {
  async function favorites(req: FastifyRequest, write: boolean) {
    const { projectId } = pathParams.parse(req.params);
    const scope = await scopeFor(auth, req, projectId);
    return userScoped(scope, async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: scope.projectId },
        select: { kind: true },
      });
      if (!project || project.kind === "personal")
        throw new DomainError("NOT_FOUND", 404);

      const input = write ? mutation.parse(req.body) : null;
      const key = { projectId, userId: scope.userId, listId };
      const where = { projectId_userId_listId: key };
      // The scoped transaction already locks this project, including the first
      // write before a preference row exists. RLS independently scopes the row.
      const [row, available] = await Promise.all([
        tx.projectListPreference.findUnique({
          where,
          select: { preferences: true },
        }),
        enabledModules(tx, scope).then((active) => availableErpTargets(scope, active, config)),
      ]);
      const parsed = row && stored.safeParse(row.preferences);
      if (parsed && !parsed.success)
        throw new DomainError("ERP_FAVORITES_STORAGE_INVALID", 500);
      const current = parsed ? parsed.data : empty;
      if (!input) return projectFavorites(current, available);

      const items = applyMutation(current, input, available);
      if (items === current.items) return projectFavorites(current, available);
      const updated = {
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        items,
      };
      await tx.projectListPreference.upsert({
        where,
        create: {
          ...key,
          workspaceId: scope.workspaceId,
          preferences: updated,
        },
        update: { preferences: updated },
      });
      return projectFavorites(updated, available);
    });
  }

  app.get(path, routeOptions(), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return favorites(req, false);
  });
  app.patch(path, routeOptions(mutation), (req) => favorites(req, true));
}
