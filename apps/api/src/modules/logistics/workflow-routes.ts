import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import {
  shipmentWorkflowCancelInput,
  shipmentWorkflowDelivery,
  shipmentWorkflowEditInput,
  shipmentWorkflowHandoverInput,
  shipmentWorkflowParcel,
  shipmentWorkflowVersionInput,
} from "../../../../../packages/schemas/src/logistics-shipment-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireShipmentWorkflow } from "./workflow-access.ts";
import {
  bookWorkflowShipment,
  cancelWorkflowShipment,
  editWorkflowShipment,
  handoverWorkflowShipment,
  readShipmentWorkflow,
  reconcileWorkflowBooking,
  reconcileWorkflowCancellation,
} from "./workflow-shipment.ts";

const uuid = z.uuid().toLowerCase();
const params = z.object({ projectId: uuid, id: uuid });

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
      params: contract(params, "input"),
      ...(body && { body: contract(body, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const shipmentWorkflowRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/shipping/workflow";
  const parcels = base + "/parcels/:id";

  app.get(base + "/deliveries/:id", options(shipmentWorkflowDelivery), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, async (tx, scope, params) => {
      await requireShipmentWorkflow(tx, scope);
      return readShipmentWorkflow(tx, scope, uuid.parse(params.id));
    });
  });
  app.patch(parcels, options(shipmentWorkflowParcel, shipmentWorkflowEditInput), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, WRITE, async (tx, scope, params) => {
      await requireShipmentWorkflow(tx, scope);
      return editWorkflowShipment(
        tx, scope, uuid.parse(params.id), shipmentWorkflowEditInput.parse(req.body),
      );
    });
  });
  app.post(parcels + "/handover", options(shipmentWorkflowParcel, shipmentWorkflowHandoverInput), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, WRITE, async (tx, scope, params) => {
      await requireShipmentWorkflow(tx, scope);
      return handoverWorkflowShipment(
        tx, scope, uuid.parse(params.id), shipmentWorkflowHandoverInput.parse(req.body),
      );
    });
  });

  // Acquire the scoped transaction only for local authorization. Carrier
  // operations persist their leases before crossing the provider boundary.
  function carrierAction<T extends z.ZodType>(
    suffix: string,
    body: T | undefined,
    operation: (scope: Scope, id: string, input: z.output<T>) => Promise<unknown>,
  ) {
    app.post(parcels + suffix, options(shipmentWorkflowParcel, body), async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { projectId, id } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, WRITE);
      await scoped(scope.workspaceId, scope.projectId, (tx) => requireShipmentWorkflow(tx, scope));
      return operation(scope, id, body?.parse(req.body) as z.output<T>);
    });
  }

  carrierAction("/book", shipmentWorkflowVersionInput, (scope, id, input) =>
    bookWorkflowShipment(scope, id, input.expectedVersion),
  );
  carrierAction("/cancel", shipmentWorkflowCancelInput, cancelWorkflowShipment);
  carrierAction("/book/reconcile", undefined, reconcileWorkflowBooking);
  carrierAction("/cancel/reconcile", undefined, reconcileWorkflowCancellation);
};
