import { z } from "zod";
import type { FastifyRequest } from "fastify";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createShippingAccount,
  createShippingCarrier,
  createShippingMethod,
  createShippingSender,
  patchShippingAccount,
  patchShippingCarrier,
  patchShippingMethod,
  patchShippingSender,
  shippingAccountConnectionOptions,
  shippingAccountConnectionQuery,
  shippingAccountView,
  shippingCarrierView,
  shippingMethodView,
  shippingSenderView,
} from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import {
  fileRow,
  readFile,
  storeFileWithReference,
} from "../../platform/files/files.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS } from "./permissions.ts";
import {
  attachShippingCarrierLogo,
  listShippingAccountConnections,
  listShippingAccounts,
  listShippingCarriers,
  listShippingMethods,
  listShippingSenders,
  logoTypes,
  saveShippingAccount,
  saveShippingCarrier,
  saveShippingMethod,
  saveShippingSender,
} from "./shipping-master.ts";

const base = "/api/projects/:projectId/finance/shipping/master";
const logoPath = `${base}/carriers/:id/logo`;
const routeId = z.uuid().toLowerCase();
const logoVersion = z.coerce.number().int().positive().max(2_147_483_646);
const logoLimit = 1024 * 1024;

function contract(schema: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...definition } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return definition;
}

function routeOptions(view: z.ZodType, body?: z.ZodType, query?: z.ZodType) {
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: contract(body, "input") }),
      ...(query && { querystring: contract(query, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const shippingMasterRoutes: RoutesContribution = ({ app, auth }) => {
  function collection<Create, Patch>(
    name: string,
    view: z.ZodType,
    create: z.ZodType<Create>,
    patch: z.ZodType<Patch>,
    list: (tx: DbTx, scope: Scope) => Promise<unknown>,
    save: (
      tx: DbTx,
      scope: Scope,
      input: Create | Patch,
      id?: string,
    ) => Promise<unknown>,
  ) {
    const path = `${base}/${name}`;
    const listView = z.object({ canManage: z.boolean(), items: z.array(view) });
    app.get(path, routeOptions(listView), (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, list);
    });
    app.post(path, routeOptions(view, create), (req) =>
      inModule(auth, req, SETTINGS, (tx, scope) =>
        save(tx, scope, create.parse(req.body)),
      ),
    );
    app.patch(path + "/:id", routeOptions(view, patch), (req) =>
      inModule(auth, req, SETTINGS, (tx, scope, params) =>
        save(tx, scope, patch.parse(req.body), routeId.parse(params.id)),
      ),
    );
  }
  collection(
    "carriers",
    shippingCarrierView,
    createShippingCarrier,
    patchShippingCarrier,
    listShippingCarriers,
    saveShippingCarrier,
  );
  collection(
    "accounts",
    shippingAccountView,
    createShippingAccount,
    patchShippingAccount,
    listShippingAccounts,
    saveShippingAccount,
  );
  app.get(
    `${base}/accounts/connection-options`,
    routeOptions(
      shippingAccountConnectionOptions,
      undefined,
      shippingAccountConnectionQuery,
    ),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, (tx, scope) => {
        const { carrierId, environment } = shippingAccountConnectionQuery.parse(
          req.query,
        );
        return listShippingAccountConnections(
          tx,
          scope,
          carrierId,
          environment,
        );
      });
    },
  );
  collection(
    "senders",
    shippingSenderView,
    createShippingSender,
    patchShippingSender,
    listShippingSenders,
    saveShippingSender,
  );
  collection(
    "methods",
    shippingMethodView,
    createShippingMethod,
    patchShippingMethod,
    listShippingMethods,
    saveShippingMethod,
  );

  app.get(logoPath, async (req, reply) => {
    const params = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, params.projectId, READ);
    const fileId = await scoped(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        await requireModule(tx, scope);
        const row = await tx.logisticsCarrier.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: routeId.parse(params.id),
          },
          select: { logoFileId: true },
        });
        if (!row?.logoFileId) throw new DomainError("NOT_FOUND", 404);
        const file = await fileRow(tx, scope, row.logoFileId);
        if (file.moduleId !== "logistics" || !logoTypes.has(file.mime))
          throw new DomainError("NOT_FOUND", 404);
        return file.id;
      },
    );
    const file = await readFile(scope, fileId);
    return reply
      .type(file.file.mime)
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .send(Buffer.from(file.bytes));
  });

  // Dedicated module route for private image files. Authenticate and reject
  // unsupported types before Fastify reads the bounded body.
  const upload = new WeakMap<FastifyRequest, Scope>();
  app.register(async (child) => {
    child.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: logoLimit },
      (_req, body, done) => done(null, body),
    );
    child.put(
      logoPath,
      {
        bodyLimit: logoLimit,
        onRequest: async (req) => {
          const { projectId } = req.params as { projectId: string };
          const scope = await scopeFor(auth, req, projectId, SETTINGS);
          if (
            req.headers["content-type"] !== "application/octet-stream" ||
            !logoTypes.has(String(req.headers["x-file-type"]))
          ) {
            throw new DomainError("SHIPPING_LOGO_INVALID", 415);
          }
          await scoped(scope.workspaceId, scope.projectId, (tx) =>
            requireModule(tx, scope),
          );
          upload.set(req, scope);
        },
      },
      async (req) => {
        const scope = upload.get(req);
        if (!scope || !Buffer.isBuffer(req.body))
          throw new DomainError("SHIPPING_LOGO_INVALID", 415);
        const id = routeId.parse((req.params as { id: string }).id);
        const version = logoVersion.parse(
          (req.query as { version: string }).version,
        );
        return storeFileWithReference(
          scope,
          {
            moduleId: "logistics",
            bytes: req.body,
            mime: String(req.headers["x-file-type"]),
            name: "carrier-logo",
          },
          async (tx, file) => {
            await requireModule(tx, scope);
            return attachShippingCarrierLogo(tx, scope, id, version, file.id);
          },
        );
      },
    );
  });
};
