import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createManagedShipmentInput,
  dispatchManagedShipmentInput,
  managedShipmentView,
  managedTrackingEventInput,
  managedTrackingEventView,
  managedShipmentDraftInput,
  shippingMethodOptions,
} from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import {
  shippingTariffPreview,
  shippingTariffSnapshot,
} from "../../../../../packages/schemas/src/logistics-tariff-shipment.ts";
import {
  previewShipmentTariffs,
  readShipmentTariff,
} from "./shipment-tariff.ts";
import { maxFileBytes } from "../../platform/files/files.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { DomainError } from "../../shared.ts";
import { inModule } from "./http.ts";
import {
  assertManagedLabelUploadAllowed,
  dispatchManagedShipment,
  managedShipmentView as readManagedShipment,
  managedShippingOptions,
  prepareManagedShipment,
  recordManagedTracking,
  stageManagedShipmentLabel,
} from "./managed-shipment.ts";
import { READ, WRITE } from "./permissions.ts";

const uuid = z.uuid().toLowerCase();
const labelUploadResponse = z.strictObject({ id: uuid });

function options(view: z.ZodType, body?: z.ZodType) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...schema } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
    });
    return schema;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: contract(body, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const managedShipmentRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/shipping";
  app.get(
    base + "/methods/options",
    options(shippingMethodOptions),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, managedShippingOptions);
    },
  );
  app.post(
    base + "/managed",
    options(managedShipmentView, createManagedShipmentInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        prepareManagedShipment(
          tx,
          scope,
          createManagedShipmentInput.parse(req.body),
        ),
      ),
  );
  app.get(base + "/:id/method", options(managedShipmentView), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope, params) =>
      readManagedShipment(tx, scope, uuid.parse(params.id)),
    );
  });
  app.post(
    base + "/:id/dispatch",
    options(managedShipmentView, dispatchManagedShipmentInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        dispatchManagedShipment(
          tx,
          scope,
          uuid.parse(params.id),
          dispatchManagedShipmentInput.parse(req.body),
        ),
      ),
  );
  app.post(
    base + "/:id/tracking/events",
    options(managedTrackingEventView, managedTrackingEventInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        recordManagedTracking(
          tx,
          scope,
          uuid.parse(params.id),
          managedTrackingEventInput.parse(req.body),
        ),
      ),
  );
  app.post(
    base + "/tariffs/preview",
    options(shippingTariffPreview, managedShipmentDraftInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, scope) =>
        previewShipmentTariffs(
          tx,
          scope,
          managedShipmentDraftInput.parse(req.body),
        ),
      );
    },
  );
  app.get(
    base + "/:id/tariff",
    options(shippingTariffSnapshot),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, scope, params) =>
        readShipmentTariff(tx, scope, uuid.parse(params.id)),
      );
    },
  );
  app.register(async (child) => {
    const bodyLimit = maxFileBytes();
    const uploadScopes = new WeakMap<object, Scope>();
    child.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit },
      (_req, body, done) => done(null, body),
    );
    child.put<{ Params: { projectId: string; id: string } }>(
      base + "/:id/label-file",
      {
        ...options(labelUploadResponse),
        bodyLimit,
        onRequest: async (req) => {
          const scope = await scopeFor(auth, req, req.params.projectId, WRITE);
          await scoped(scope.workspaceId, scope.projectId, (tx) =>
            assertManagedLabelUploadAllowed(
              tx,
              scope,
              uuid.parse(req.params.id),
            ),
          );
          uploadScopes.set(req, scope);
        },
      },
      async (req) => {
        if (!Buffer.isBuffer(req.body))
          throw new DomainError("SHIPPING_LABEL_BODY_INVALID", 415);
        const scope = uploadScopes.get(req);
        if (!scope) throw new DomainError("FORBIDDEN", 403);
        return stageManagedShipmentLabel(
          scope,
          uuid.parse(req.params.id),
          req.body,
        );
      },
    );
  });
};
