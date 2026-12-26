import { z } from "zod";
import {
  shipmentWorkflowBatch,
  shipmentWorkflowBatchExecuteInput,
  shipmentWorkflowBatchPreview,
  shipmentWorkflowBatchPreviewInput,
} from "../../../../../packages/schemas/src/logistics-shipment-batch.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  executeShipmentWorkflowBatch,
  previewShipmentWorkflowBatch,
  readShipmentWorkflowBatch,
  resumeShipmentWorkflowBatch,
} from "./workflow-batch.ts";

const project = z.object({ projectId: z.uuid().toLowerCase() });
const batch = project.extend({ id: z.uuid().toLowerCase() });

function routeOptions(params: z.ZodType, output: z.ZodType, body?: z.ZodType) {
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
      response: { 200: contract(output, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const shipmentWorkflowBatchRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  const path = "/api/projects/:projectId/finance/shipping/workflow/batches";
  app.post(
    `${path}/preview`,
    routeOptions(
      project,
      shipmentWorkflowBatchPreview,
      shipmentWorkflowBatchPreviewInput,
    ),
    async (req, reply) => {
      const { projectId } = project.parse(req.params);
      reply.header("Cache-Control", "private, no-store");
      const scope = await scopeFor(auth, req, projectId, WRITE);
      return previewShipmentWorkflowBatch(
        scope,
        shipmentWorkflowBatchPreviewInput.parse(req.body),
      );
    },
  );
  app.post(
    path,
    routeOptions(
      project,
      shipmentWorkflowBatch,
      shipmentWorkflowBatchExecuteInput,
    ),
    async (req, reply) => {
      const { projectId } = project.parse(req.params);
      reply.header("Cache-Control", "private, no-store");
      const scope = await scopeFor(auth, req, projectId, WRITE);
      return executeShipmentWorkflowBatch(
        scope,
        shipmentWorkflowBatchExecuteInput.parse(req.body),
      );
    },
  );
  app.get(
    `${path}/:id`,
    routeOptions(batch, shipmentWorkflowBatch),
    async (req, reply) => {
      const { projectId, id } = batch.parse(req.params);
      reply.header("Cache-Control", "private, no-store");
      const scope = await scopeFor(auth, req, projectId, READ);
      return readShipmentWorkflowBatch(scope, id);
    },
  );
  app.post(
    `${path}/:id/resume`,
    routeOptions(batch, shipmentWorkflowBatch),
    async (req, reply) => {
      const { projectId, id } = batch.parse(req.params);
      reply.header("Cache-Control", "private, no-store");
      const scope = await scopeFor(auth, req, projectId, WRITE);
      return resumeShipmentWorkflowBatch(scope, id);
    },
  );
};
