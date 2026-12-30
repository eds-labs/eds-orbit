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
import { shipmentCostList, shipmentCostQuery, shipmentCostView } from "../../../../../packages/schemas/src/logistics-shipment-costs.ts";
import { listShipmentCosts, readShipmentCosts } from "./shipment-cost-report.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import { requireShipmentWorkflow } from "./workflow-access.ts";

const uuid = z.uuid().toLowerCase();
const labelUploadResponse = z.strictObject({ id: uuid });
const labelUploadQuery = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
});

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
  const costListOptions = options(shipmentCostList);
  const { $schema: _draft, ...costQuery } = z.toJSONSchema(shipmentCostQuery, { target: "draft-7", io: "input" });
  app.get(base + "/costs", { ...costListOptions, schema: { ...costListOptions.schema, querystring: costQuery } }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, (tx, scope) => listShipmentCosts(tx, scope, req.query));
  });
  app.get(base + "/:id/costs", options(shipmentCostView), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, (tx, scope, params) => readShipmentCosts(tx, scope, uuid.parse(params.id)));
  });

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
      inModule(auth, req, WRITE, async (tx, scope) => {
        const input = createManagedShipmentInput.parse(req.body);
        if (input.replacesShipmentId) await requireShipmentWorkflow(tx, scope);
        return prepareManagedShipment(tx, scope, input);
      }),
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
    const uploadScopes = new WeakMap<object, {
      scope: Scope;
      expectedVersion?: number;
    }>();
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
          const { expectedVersion } = labelUploadQuery.parse(req.query);
          await scoped(scope.workspaceId, scope.projectId, async (tx) => {
            if (expectedVersion !== undefined) await requireShipmentWorkflow(tx, scope);
            await assertManagedLabelUploadAllowed(
              tx,
              scope,
              uuid.parse(req.params.id),
              expectedVersion,
            );
          });
          uploadScopes.set(req, { scope, expectedVersion });
        },
      },
      async (req) => {
        if (!Buffer.isBuffer(req.body))
          throw new DomainError("SHIPPING_LABEL_BODY_INVALID", 415);
        const upload = uploadScopes.get(req);
        if (!upload) throw new DomainError("FORBIDDEN", 403);
        const { scope, expectedVersion } = upload;
        return stageManagedShipmentLabel(
          scope,
          uuid.parse(req.params.id),
          req.body,
          expectedVersion === undefined ? undefined : {
            expectedVersion,
            validate: (tx) => requireShipmentWorkflow(tx, scope),
          },
        );
      },
    );
  });
};
