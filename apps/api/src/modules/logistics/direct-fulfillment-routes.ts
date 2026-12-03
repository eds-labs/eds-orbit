import { z } from "zod";
import type { FastifyRequest } from "fastify";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  cancelDirectFulfillment,
  directCandidates,
  directCandidateQuery,
  directLogisticsQueue,
  directPurchaseReleasePreview,
  directPurchasingDetail,
  directPurchasingQueue,
  directQueueQuery,
  directSalesView,
  directSummary,
  directTrackingInput,
  dispatchDirectFulfillment,
  releaseDirectFulfillment,
  requestDirectFulfillment,
} from "../../../../../packages/schemas/src/direct-fulfillment.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import {
  ORDER_CANCEL,
  ORDER_ISSUE,
  READ as PURCHASE_READ,
} from "../purchasing/contract.ts";
import { SALES_READ, SALES_WRITE } from "../sales/contract.ts";
import { recordSupplierTracking } from "./direct-dispatch.ts";
import {
  cancelDirectFulfillmentOrder,
  directQueue,
  dispatchDirectFulfillmentOrder,
  dispatchedFulfillment,
  previewDirectFulfillmentOrder,
  purchaseCandidates,
  purchaseDetail,
  releaseDirectFulfillmentOrder,
  salesFulfillment,
  submitDirectFulfillment,
} from "./direct-fulfillment.ts";
import { READ, WRITE } from "./permissions.ts";

const uuid = z.uuid().toLowerCase();
function declaration(
  view: z.ZodType,
  request?: { body?: z.ZodType; querystring?: z.ZodType },
) {
  const shape = (schema: z.ZodType, io: "input" | "output") => {
    const { $schema: _draft, ...fields } = z.toJSONSchema(schema, {
      target: "draft-7",
      io,
    });
    return fields;
  };
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      response: { 200: shape(view, "output") },
      ...(request?.body && { body: shape(request.body, "input") }),
      ...(request?.querystring && {
        querystring: shape(request.querystring, "input"),
      }),
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

/** The composition root mounts these routes without inheriting one module's member role. */
export const directFulfillmentRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/fulfillment/dropshipping";
  const sales = base + "/sales/:id";
  const purchasing = base + "/purchasing";
  const logistics = base + "/logistics";
  const recordId = (request: FastifyRequest) =>
    uuid.parse((request.params as { id: string }).id);

  async function run<T>(
    request: FastifyRequest,
    moduleId: "sales" | "purchasing" | "logistics",
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) {
    const { projectId } = request.params as { projectId: string };
    const scope = moduleScope(
      await scopeFor(auth, request, uuid.parse(projectId)),
      moduleId,
    );
    authorize(scope, permission);
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, moduleId);
      return task(tx, scope);
    });
  }

  app.get(sales, declaration(directSalesView), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return run(req, "sales", SALES_READ, (tx, scope) =>
      salesFulfillment(tx, scope, recordId(req)),
    );
  });
  app.post(
    sales,
    declaration(directSalesView, { body: requestDirectFulfillment }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "sales", SALES_WRITE, (tx, scope) =>
        submitDirectFulfillment(
          tx,
          scope,
          recordId(req),
          requestDirectFulfillment.parse(req.body),
        ),
      );
    },
  );
  app.get(
    purchasing,
    declaration(directPurchasingQueue, { querystring: directQueueQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "purchasing", PURCHASE_READ, (tx, scope) =>
        directQueue(
          tx,
          scope,
          "purchasing",
          directQueueQuery.parse(req.query).page,
        ),
      );
    },
  );
  app.get(
    purchasing + "/:id",
    declaration(directPurchasingDetail),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "purchasing", ORDER_ISSUE, (tx, scope) =>
        purchaseDetail(tx, scope, recordId(req)),
      );
    },
  );
  app.get(
    purchasing + "/:id/candidates",
    declaration(directCandidates, { querystring: directCandidateQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "purchasing", ORDER_ISSUE, (tx, scope) =>
        purchaseCandidates(
          tx,
          scope,
          recordId(req),
          directCandidateQuery.parse(req.query).afterSupplierId,
        ),
      );
    },
  );
  app.post(
    purchasing + "/:id/issue-amounts",
    declaration(directPurchaseReleasePreview, {
      body: releaseDirectFulfillment,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "purchasing", ORDER_ISSUE, (tx, scope) =>
        previewDirectFulfillmentOrder(
          tx,
          scope,
          recordId(req),
          releaseDirectFulfillment.parse(req.body),
        ),
      );
    },
  );
  app.post(
    purchasing + "/:id/release",
    declaration(directSummary, { body: releaseDirectFulfillment }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "purchasing", ORDER_ISSUE, (tx, scope) =>
        releaseDirectFulfillmentOrder(
          tx,
          scope,
          recordId(req),
          releaseDirectFulfillment.parse(req.body),
        ),
      );
    },
  );
  app.post(
    purchasing + "/:id/cancel",
    declaration(directSummary, { body: cancelDirectFulfillment }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "purchasing", ORDER_CANCEL, (tx, scope) =>
        cancelDirectFulfillmentOrder(
          tx,
          scope,
          recordId(req),
          cancelDirectFulfillment.parse(req.body),
        ),
      );
    },
  );
  app.get(
    logistics,
    declaration(directLogisticsQueue, { querystring: directQueueQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "logistics", READ, (tx, scope) =>
        directQueue(
          tx,
          scope,
          "logistics",
          directQueueQuery.parse(req.query).page,
        ),
      );
    },
  );
  app.post(
    logistics + "/:id/dispatch",
    declaration(directSummary, { body: dispatchDirectFulfillment }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "logistics", WRITE, (tx, scope) =>
        dispatchDirectFulfillmentOrder(
          tx,
          scope,
          recordId(req),
          dispatchDirectFulfillment.parse(req.body),
        ),
      );
    },
  );
  app.post(
    logistics + "/:id/tracking",
    declaration(directSummary, { body: directTrackingInput }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return run(req, "logistics", WRITE, async (tx, scope) => {
        const input = directTrackingInput.parse(req.body);
        if (Date.parse(input.occurredAt) > Date.now())
          throw new z.ZodError([
            {
              code: "custom",
              path: ["occurredAt"],
              message: "Tracking timestamp is in the future",
            },
          ]);
        const { shipmentId, view } = await dispatchedFulfillment(
          tx,
          scope,
          recordId(req),
        );
        await recordSupplierTracking(tx, scope, shipmentId, input);
        return view();
      });
    },
  );
};
