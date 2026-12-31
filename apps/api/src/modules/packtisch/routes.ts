import { packArticleImage, packPackagingOptions } from "./options.ts";
import { SALES_SETTINGS } from "../sales/contract.ts";
import { LOGISTICS_WRITE } from "../logistics/contract.ts";
import { INVENTORY_WRITE } from "../inventory/contract.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import {
  acknowledgePackPrint,
  claimPackPrint,
  renewPackPrint,
  reprintPackPrint,
  stationPrintAck,
  stationPrintClaim,
  stationPrintPdf,
  stationReprint,
  submitPackPrint,
  submitStationPrint,
} from "./print.ts";
import {
  handoverPackShipment,
  packHandoverInput,
  packShipmentInput,
  packShipmentStatus,
  preparePackShipment,
} from "./shipping.ts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { printJobView, printState } from "../../../../../packages/schemas/src/erp-document-output.ts";
import { shippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import { managedShipmentView } from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import type { Config } from "../../../../../packages/config/src/index.ts";
import {
  authDb,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  packAction,
  packClaimInput,
  packContextView,
  packCompatibilityView,
  packProjectList,
  packSetupView,
  packDeviceInput,
  packEnrollInput,
  packHeartBeatInput,
  packId,
  packOrderView,
  packPackagingView,
  packMaterialQuery,
  packMaterialView,
  packQueueQuery,
  packQueueView,
  packRecoveriesView,
  packResolveInput,
  packRouteInput,
  packSessionView,
  packSessionQuery,
  packStationInput,
} from "../../../../../packages/schemas/src/packtisch.ts";
import {
  administrationEnabled,
  systemAdminFor,
} from "../../platform/administration/authz.ts";
import { systemAudit } from "../../platform/administration/audit.ts";
import { DomainError } from "../../platform/shared.ts";
import {
  scopeForProjectMember,
  userFor,
  type Auth,
} from "../../platform/tenancy/auth.ts";
import { businessProjectsWhere } from "../../platform/tenancy/member-scope.ts";
import { packtischActor } from "../../platform/packtisch/oauth.ts";
import { PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { packPrintPort } from "../../platform/packtisch/print-port.ts";
import { packTenant } from "../../platform/packtisch/assignments.ts";
import { packMaterialOptions } from "./packaging.ts";
import {
  claimPackTask,
  claimPackBarcode,
  mutatePackSession,
  packOrderDetails,
  packQueue,
  packRecoveries,
  readPackSession,
  resolvePackSession,
  releasePackTaskForWeb,
} from "./sessions.ts";
import {
  desktopScope,
  enrollPackDevice,
  invitePackDevice,
  listPackStations,
  requirePackModules,
  requirePackSettings,
  revokePackDevice,
  rotatePackDeviceInvitation,
  savePackRoute,
  savePackStation,
  stationBinding,
  type StationBinding,
} from "./stations.ts";

const setupPrefix = "/api/desktop/v1/packtisch";
const projectsPath = setupPrefix + "/projects";
const compatibilityPath = setupPrefix + "/compatibility";
const projectPage = z.strictObject({ cursor: packId.optional() });
const stationPrefix = "/api/desktop/v1/projects/:projectId/packtisch";
const adminPrefix = "/api/projects/:projectId/erp/packtisch";
const releasePath = adminPrefix + "/tasks/:id/release";
const pilotPath = "/api/admin/packtisch/pilot-users/:id";
const pilotUser = z.string().min(1).max(120);
const deferredRequest = { openApiDeferredRequest: true as const };
const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: "draft-7", io: "input" });
const bearerSecurity = [{ packtischBearer: [] }];
const security = [
  { packtischBearer: [], packtischDevice: [], packtischCredential: [] },
];
const stationResponse = (
  schema: z.ZodType,
  request: {
    body?: z.ZodType;
    query?: z.ZodType;
    device?: boolean;
  } = {},
) => ({
  config: { ...deferredRequest, openApiResponse: "declared" as const },
  schema: {
    security: request.device === false ? bearerSecurity : security,
    response: { 200: json(schema) },
    ...(request.body && { body: json(request.body) }),
    ...(request.query && { querystring: json(request.query) }),
  },
});
const sessionDoc = stationResponse(packSessionView);
const signedPrintClaim = z.strictObject({
  job: printJobView,
  envelope: z
    .strictObject({
      payload: z.string(),
      publicKey: z.string(),
      signature: z.string(),
    })
    .nullable(),
});

function idOf(req: FastifyRequest) {
  return packId.parse((req.params as { id?: unknown }).id);
}

// Desktop v1 stations use the existing shipment fields. New catalog details
// are consumed inside Logistics and must not change this device projection.
const stationShipmentView = managedShipmentView.extend({
  method: shippingMethodSnapshot.omit({
    dispatchMode: true,
    warehouseId: true,
    customerInformation: true,
  }),
});

export function desktopPacktischRequest(req: FastifyRequest) {
  // Desktop authorization never consumes browser cookies.
  const route = req.routeOptions.url;
  return route === projectsPath || route === compatibilityPath ||
    (route?.startsWith(stationPrefix) ?? false);
}

export function packtischRouteUnavailable(config: Config, route: string) {
  return (
    config.ORBIT_PACKTISCH !== "true" &&
    (route === projectsPath || route === compatibilityPath ||
      route.startsWith(stationPrefix) ||
      (route.startsWith(adminPrefix) && route !== releasePath) ||
      route === pilotPath)
  );
}

export function registerPacktischRoutes(
  app: FastifyInstance,
  auth: Auth,
  config: Config,
) {
  function enabled() {
    if (config.ORBIT_PACKTISCH !== "true")
      throw new DomainError("NOT_FOUND", 404);
  }

  async function projectOwner(req: FastifyRequest) {
    const user = await userFor(auth, req);
    const projectId = packId.parse(
      (req.params as { projectId?: unknown }).projectId,
    );
    return scopeForProjectMember(req, user.id, projectId, PROJECT_OWN);
  }

  async function admin<T>(
    req: FastifyRequest,
    run: (tx: DbTx, s: Scope) => Promise<T>,
  ) {
    enabled();
    const s = await projectOwner(req);
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      await requirePackSettings(tx, s);
      return run(tx, s);
    });
  }

  async function desktop<T>(
    req: FastifyRequest,
    write: boolean,
    run: (tx: DbTx, s: Scope) => Promise<T>,
  ) {
    enabled();
    const s = await desktopScope(
      req,
      config,
      (req.params as { projectId?: unknown }).projectId,
    );
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      await requirePackModules(tx, s, write);
      return run(tx, s);
    });
  }

  function station<T>(
    req: FastifyRequest,
    write: boolean,
    run: (tx: DbTx, s: Scope, bound: StationBinding) => Promise<T>,
  ) {
    return desktop(req, write, async (tx, s) =>
      run(tx, s, await stationBinding(tx, s, req)),
    );
  }

  app.get(adminPrefix + "/stations", { config: deferredRequest }, (req) =>
    admin(req, listPackStations),
  );
  app.post(releasePath, { config: deferredRequest }, async (req) => {
    const scope = await projectOwner(req);
    authorize(moduleScope(scope, "sales"), SALES_SETTINGS);
    const { reason } = z
      .strictObject({ reason: z.string().trim().min(3).max(400) })
      .parse(req.body);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      releasePackTaskForWeb(tx, scope, idOf(req), reason),
    );
  });
  app.post(
    adminPrefix + "/stations",
    { config: deferredRequest, schema: { body: json(packStationInput) } },
    (req) =>
      admin(req, (tx, s) =>
        savePackStation(tx, s, undefined, packStationInput.parse(req.body)),
      ),
  );
  app.put(
    adminPrefix + "/stations/:id",
    { config: deferredRequest, schema: { body: json(packStationInput) } },
    (req) =>
      admin(req, (tx, s) =>
        savePackStation(tx, s, idOf(req), packStationInput.parse(req.body)),
      ),
  );
  app.put(
    adminPrefix + "/routes",
    { config: deferredRequest, schema: { body: json(packRouteInput) } },
    (req) =>
      admin(req, (tx, s) =>
        savePackRoute(tx, s, packRouteInput.parse(req.body)),
      ),
  );
  app.post(
    adminPrefix + "/stations/:id/devices",
    { config: deferredRequest, schema: { body: json(packDeviceInput) } },
    (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return admin(req, (tx, s) =>
        invitePackDevice(
          tx,
          s,
          idOf(req),
          packDeviceInput.parse(req.body).label,
        ),
      );
    },
  );
  app.post(
    adminPrefix + "/devices/:id/invitation",
    {
      config: deferredRequest,
      schema: {
        response: { 200: json(z.strictObject({
          deviceId: packId,
          code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          expiresAt: z.iso.datetime(),
        })) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return admin(req, (tx, s) => rotatePackDeviceInvitation(tx, s, idOf(req)));
    },
  );
  app.delete(adminPrefix + "/devices/:id", { config: deferredRequest }, (req) =>
    admin(req, (tx, s) => revokePackDevice(tx, s, idOf(req))),
  );

  app.put(
    pilotPath,
    {
      config: deferredRequest,
      schema: { params: json(z.object({ id: pilotUser })) },
    },
    async (req) => {
      enabled();
      if (!administrationEnabled()) throw new DomainError("NOT_FOUND", 404);
      const { userId } = await systemAdminFor(auth, req);
      const target = pilotUser.parse((req.params as { id?: unknown }).id);
      const { allowed } = z
        .strictObject({ allowed: z.boolean() })
        .parse(req.body);
      return authDb.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({
          where: { id: target, banned: false },
          data: { packtischPilot: allowed },
        });
        if (!updated.count) throw new DomainError("NOT_FOUND", 404);
        if (!allowed) {
          await tx.session.updateMany({
            where: { userId: target },
            data: { packtischMfaAt: null },
          });
          await tx.oauthRefreshToken.updateMany({
            where: {
              userId: target,
              clientId: "orbit-packtisch",
              revoked: null,
            },
            data: { revoked: new Date() },
          });
          await tx.oauthAccessToken.updateMany({
            where: {
              userId: target,
              clientId: "orbit-packtisch",
              revoked: null,
            },
            data: { revoked: new Date() },
          });
        }
        await systemAudit(
          {
            actorId: userId,
            targetType: "user",
            targetId: target,
            action: "packtisch.pilot_access_changed",
            metadata: { allowed },
          },
          tx,
        );
        return { userId: target, allowed };
      });
    },
  );

  app.get(compatibilityPath, {
    config: { openApiResponse: "declared" },
    schema: { response: { 200: json(packCompatibilityView) } },
  }, async () => {
    enabled();
    return {
      product: "Orbit ERP",
      serverVersion: (process.env.ORBIT_VERSION || process.env.npm_package_version || "unknown").slice(0, 120),
      protocol: { min: 1, max: 1 },
      minDesktopVersion: "0.2.0-beta.1",
    };
  });

  app.get(projectsPath, {
    ...stationResponse(packProjectList, { device: false }),
    schema: {
      ...stationResponse(packProjectList, { device: false }).schema,
      querystring: json(projectPage),
    },
  }, async (req) => {
    enabled();
    const userId = await packtischActor(req, config);
    const { cursor } = projectPage.parse(req.query);
    const projects = await authDb.project.findMany({
      where: { ...businessProjectsWhere(userId), archivedAt: null, ...(cursor && { id: { gt: cursor } }) },
      select: { id: true, name: true, workspace: { select: { name: true } } },
      orderBy: { id: "asc" },
      take: 51,
    });
    const page = projects.slice(0, 50);
    return {
      items: page.map(({ id, name, workspace }) => ({ id, name, workspaceName: workspace.name })),
      cursor: projects.length > page.length ? page.at(-1)!.id : null,
    };
  });

  app.get(stationPrefix + "/setup", stationResponse(packSetupView, { device: false }), (req) =>
    desktop(req, true, async (tx, s) => {
      const tenant = packTenant(s);
      const grants = await tx.packStationGrant.findMany({
        where: { ...tenant, userId: s.userId, role: { in: ["operator", "supervisor"] } },
        select: { stationId: true },
      });
      const stations = await tx.packWorkstation.findMany({
        where: { ...tenant, id: { in: grants.map(({ stationId }) => stationId) }, enabled: true },
        select: { id: true, name: true, site: true, warehouseId: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 100,
      });
      const warehouses = await tx.inventoryWarehouse.findMany({
        where: { ...tenant, id: { in: stations.map(({ warehouseId }) => warehouseId) } },
        select: { id: true, name: true },
      });
      const names = new Map(warehouses.map(({ id, name }) => [id, name]));
      return { items: stations.map(({ id, name, site, warehouseId }) => ({
        id, name, site, warehouseName: names.get(warehouseId) ?? site,
      })) };
    }),
  );

  app.get(stationPrefix + "/context", stationResponse(packContextView), (req) =>
    station(req, false, async (tx, s, bound) => {
      const current = await tx.packSession.findFirst({
        where: {
          ...packTenant(s),
          stationId: bound.station.id,
          deviceId: bound.deviceId,
          userId: s.userId,
          status: { in: ["active", "checked", "paused"] },
        },
        orderBy: { updatedAt: "desc" },
        select: { id: true, taskId: true },
      });
      const openWork = await tx.packSession.findFirst({
        where: {
          ...packTenant(s),
          stationId: bound.station.id,
          deviceId: bound.deviceId,
          status: { in: ["active", "checked", "paused"] },
        },
        select: { id: true },
      });
      return {
        projectId: s.projectId,
        stationId: bound.station.id,
        deviceId: bound.deviceId,
        warehouseId: bound.station.warehouseId,
        stationName: bound.station.name,
        hasOpenWork: openWork !== null,
        hasPendingPrint: await packPrintPort().hasStationPrintWork(tx, moduleScope(s, "sales"), {
          site: bound.station.site, workplace: bound.station.id,
        }),
        role: bound.role,
        ...(config.ORBIT_PACKTISCH_MULTI_PARCEL === "true" && { multiParcel: true }),
        current,
      };
    }),
  );
  app.post(
    stationPrefix + "/enroll",
    stationResponse(
      z.strictObject({
        deviceId: packId,
        stationId: packId,
        credential: z.string(),
      }),
      {
        body: packEnrollInput,
        device: false,
      },
    ),
    (req) =>
      desktop(req, true, (tx, s) => {
        const { deviceId, code, expectedStationId } = packEnrollInput.parse(req.body);
        return enrollPackDevice(tx, s, deviceId, code, expectedStationId);
      }),
  );
  app.post(
    stationPrefix + "/heartbeat",
    stationResponse(z.strictObject({ serverTime: z.iso.datetime() }), {
      body: packHeartBeatInput,
    }),
    (req) =>
      station(req, false, async (tx, s, bound) => {
        const lastSeenAt = new Date();
        await tx.packDevice.updateMany({
          where: { ...packTenant(s), id: bound.deviceId },
          data: {
            lastSeenAt,
            appVersion: packHeartBeatInput.parse(req.body).appVersion,
          },
        });
        return { serverTime: lastSeenAt.toISOString() };
      }),
  );
  app.get(
    stationPrefix + "/packaging",
    stationResponse(packPackagingView),
    (req) =>
      station(req, false, async (tx, s) => ({
        items: await packPackagingOptions(tx, s, config.ORBIT_PACKTISCH_MULTI_PARCEL === "true"),
      })),
  );
  app.get(
    stationPrefix + "/packaging/:id/material",
    stationResponse(packMaterialView, { query: packMaterialQuery }),
    (req) => station(req, false, (tx, s, bound) => {
      if (config.ORBIT_PACKTISCH_MULTI_PARCEL !== "true")
        throw new DomainError("NOT_FOUND", 404);
      return packMaterialOptions(
        tx, s, bound.station.warehouseId, idOf(req),
        packMaterialQuery.parse(req.query).itemId,
      );
    }),
  );
  app.get(
    stationPrefix + "/orders/:id/articles/:articleId/image",
    stationResponse(
      z.strictObject({ mime: z.literal("image/jpeg"), data: z.base64() }),
    ),
    (req) =>
      station(req, false, (tx, s, bound) =>
        packArticleImage(
          tx,
          s,
          bound,
          idOf(req),
          z.object({ articleId: packId }).parse(req.params).articleId,
        ),
      ),
  );
  app.get(
    stationPrefix + "/recoveries",
    stationResponse(packRecoveriesView),
    (req) => station(req, false, packRecoveries),
  );
  app.get(
    stationPrefix + "/orders",
    stationResponse(packQueueView, { query: packQueueQuery }),
    (req) =>
      station(req, false, (tx, s, bound) => {
        const { limit, cursor, q } = packQueueQuery.parse(req.query);
        return packQueue(tx, s, bound, limit, cursor, q);
      }),
  );
  app.get(
    stationPrefix + "/orders/:id",
    stationResponse(packOrderView),
    (req) =>
      station(req, false, (tx, s, bound) =>
        packOrderDetails(tx, s, bound, idOf(req)),
      ),
  );
  app.post(
    stationPrefix + "/sessions",
    {
      ...sessionDoc,
      schema: { ...sessionDoc.schema, body: json(packClaimInput) },
    },
    (req) =>
      station(req, true, (tx, s, bound) => {
        const input = packClaimInput.parse(req.body);
        return "taskId" in input
          ? claimPackTask(tx, s, bound, input.taskId)
          : claimPackBarcode(tx, s, bound, input.barcode);
      }),
  );
  app.get(
    stationPrefix + "/sessions/:id",
    stationResponse(packSessionView, { query: packSessionQuery }),
    (req) => station(req, false, (tx, s, bound) =>
      readPackSession(tx, s, bound, idOf(req), packSessionQuery.parse(req.query).observationId),
    ),
  );
  app.post(
    stationPrefix + "/sessions/:id/actions",
    { ...sessionDoc, schema: { ...sessionDoc.schema, body: json(packAction) } },
    (req) =>
      station(req, true, (tx, s, bound) => {
        if ((req.body as { type?: unknown } | undefined)?.type === "book")
          authorize(moduleScope(s, "inventory"), INVENTORY_WRITE);
        return mutatePackSession(
          tx,
          s,
          bound,
          idOf(req),
          packAction.parse(req.body),
          config.ORBIT_PACKTISCH_MULTI_PARCEL === "true",
        );
      }),
  );
  app.post(
    stationPrefix + "/sessions/:id/resolve",
    {
      ...sessionDoc,
      schema: { ...sessionDoc.schema, body: json(packResolveInput) },
    },
    (req) =>
      station(req, true, (tx, s, bound) => {
        const action = (req.body as { action?: unknown } | undefined)?.action;
        if (
          (action === "takeover" || action === "release") &&
          bound.role !== "supervisor"
        )
          throw new DomainError("FORBIDDEN", 403);
        return resolvePackSession(
          tx,
          s,
          bound,
          idOf(req),
          packResolveInput.parse(req.body),
        );
      }),
  );
  app.get(
    stationPrefix + "/sessions/:id/shipments",
    stationResponse(
      z.strictObject({
        deliveryId: packId,
        shipments: z.array(stationShipmentView),
        pieces: z.array(z.strictObject({
          pieceId: packId,
          shipmentId: packId.nullable(),
          cancellationState: z.string().nullable(),
        })).optional(),
        printJobs: z.array(z.strictObject({
          kind: z.enum(["label", "delivery"]), sourceId: packId, id: packId, state: printState,
        })),
      }),
    ),
    (req) =>
      station(req, false, (tx, s, bound) =>
        packShipmentStatus(tx, s, bound, idOf(req)),
      ),
  );
  app.post(
    stationPrefix + "/sessions/:id/shipments",
    stationResponse(stationShipmentView, { body: packShipmentInput }),
    (req) =>
      station(req, true, (tx, s, bound) => {
        authorize(moduleScope(s, "logistics"), LOGISTICS_WRITE);
        return preparePackShipment(
          tx,
          s,
          bound,
          idOf(req),
          packShipmentInput.parse(req.body),
          config.ORBIT_PACKTISCH_MULTI_PARCEL === "true",
        );
      }),
  );
  app.post(
    stationPrefix + "/sessions/:id/handover",
    stationResponse(stationShipmentView, { body: packHandoverInput }),
    (req) =>
      station(req, true, (tx, s, bound) => {
        authorize(moduleScope(s, "logistics"), LOGISTICS_WRITE);
        return handoverPackShipment(
          tx,
          s,
          bound,
          idOf(req),
          packHandoverInput.parse(req.body),
        );
      }),
  );
  app.post(
    stationPrefix + "/print",
    stationResponse(z.strictObject({ jobs: z.array(printJobView) }), {
      body: submitPackPrint,
    }),
    (req) =>
      station(req, true, (tx, s, bound) =>
        submitStationPrint(tx, s, bound, submitPackPrint.parse(req.body)),
      ),
  );
  app.post(
    stationPrefix + "/print/:id/claim",
    stationResponse(signedPrintClaim, { body: claimPackPrint }),
    (req) =>
      station(req, true, (tx, s, bound) =>
        stationPrintClaim(
          tx,
          s,
          bound,
          idOf(req),
          claimPackPrint.parse(req.body),
          config.APP_ORIGIN,
        ),
      ),
  );
  app.post(
    stationPrefix + "/print/:id/renew",
    stationResponse(signedPrintClaim, { body: renewPackPrint }),
    (req) =>
      station(req, true, (tx, s, bound) =>
        stationPrintClaim(
          tx,
          s,
          bound,
          idOf(req),
          renewPackPrint.parse(req.body),
          config.APP_ORIGIN,
        ),
      ),
  );
  app.get(
    stationPrefix + "/print/:id/pdf",
    {
      config: { ...deferredRequest, openApiResponse: "declared" },
      schema: {
        security,
        querystring: json(renewPackPrint),
        response: {
          200: {
            description: "Approved PDF artifact for the active attempt",
            content: {
              "application/pdf": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const artifact = await station(req, false, (tx, s, bound) => {
        const { attemptId } = renewPackPrint.parse(req.query);
        return stationPrintPdf(tx, s, bound, idOf(req), attemptId);
      });
      return reply.type("application/pdf").send(artifact.bytes);
    },
  );
  app.post(
    stationPrefix + "/print/:id/ack",
    stationResponse(printJobView, { body: acknowledgePackPrint }),
    (req) =>
      station(req, true, (tx, s, bound) =>
        stationPrintAck(
          tx,
          s,
          bound,
          idOf(req),
          acknowledgePackPrint.parse(req.body),
        ),
      ),
  );
  app.post(
    stationPrefix + "/print/:id/reprint",
    stationResponse(printJobView, { body: reprintPackPrint }),
    (req) =>
      station(req, true, (tx, s, bound) => {
        if (bound.role !== "supervisor")
          throw new DomainError("FORBIDDEN", 403);
        return stationReprint(
          tx,
          s,
          bound,
          idOf(req),
          reprintPackPrint.parse(req.body),
        );
      }),
  );
}
