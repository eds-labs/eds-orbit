import { shipmentViewForOperator } from "./shipping-cost-access.ts";
import { shipmentParcelLines } from "../../../../../packages/schemas/src/logistics-parcel-lines.ts";
import { parcelLinesForDelivery } from "./parcel-lines.ts";
import { managedShipmentRoutes } from "./managed-shipment-routes.ts";
import { shipmentWorkflowRoutes } from "./workflow-routes.ts";
import { shipmentWorkflowBatchRoutes } from "./workflow-batch-routes.ts";
import { z } from "zod";
import type { FastifyRequest } from "fastify";
import {
  authDb,
  scoped,
  jsonSafe,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  logisticsPartnerHistoryDetailQuery,
  logisticsPartnerHistoryDetailView,
  logisticsPartnerHistoryQuery,
  logisticsPartnerHistoryView,
} from "../../../../../packages/schemas/src/logistics-partner-history.ts";
import {
  logisticsReturnContext,
  logisticsReturnCreateInput,
  logisticsReturnDetail,
  logisticsReturnDisposition,
  logisticsReturnDispositionInput,
  logisticsReturnListQuery,
  logisticsReturnListView,
  logisticsReturnReceipt,
  logisticsReturnReceiptInput,
} from "../../../../../packages/schemas/src/logistics-return.ts";
import {
  customerReplacement,
  customerReplacementApproval,
  customerReplacementContext,
  customerReplacementPreview,
  customerReplacementProposal,
} from "../../../../../packages/schemas/src/customer-return-replacement.ts";
import { shipmentOperationAssessment } from "../../../../../packages/schemas/src/shipment-article-logistics.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import {
  scopeFor,
  sessionFor,
  fromNodeHeaders,
} from "../../platform/tenancy/auth.ts";
import { PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { readFile } from "../../platform/files/files.ts";
import { DomainError } from "../../shared.ts";
import { requireModule as requireFinance } from "./gate.ts";
import { inModule as inFinance } from "./http.ts";
import { READ as FINANCE_READ, WRITE as FINANCE_WRITE } from "./permissions.ts";
import {
  getLogisticsPartnerHistoryDetail,
  listLogisticsPartnerHistory,
} from "./partner-history.ts";
import * as ship from "./service.ts";
import { recordReturnDisposition } from "./return-inspection.ts";
import {
  approveReturnReplacement,
  previewReturnReplacement,
  readReturnReplacementContext,
} from "./return-replacements.ts";

import {
  createPositionReturn,
  listReturns,
  readReturnContext,
  readReturnDetail,
  receiveReturn,
  recordReturnReceipt,
} from "./returns.ts";

const historyDetailParams = z.object({ id: z.uuid(), recordId: z.uuid() });
const wholeReturnConfirmation = z
  .strictObject({ confirmed: z.literal(true).optional() })
  .nullish();

function historyOptions(query: z.ZodType, view: z.ZodType) {
  const { $schema: _queryDraft, ...querystring } = z.toJSONSchema(query, {
    target: "draft-7",
    io: "input",
  });
  const { $schema: _viewDraft, ...response } = z.toJSONSchema(view, {
    target: "draft-7",
  });
  return {
    config: { openApiResponse: "declared" as const },
    schema: { querystring, response: { 200: response } },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

function returnOptions(
  view: z.ZodType,
  options: { params?: z.ZodType; body?: z.ZodType; query?: z.ZodType } = {},
) {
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
      ...(options.params && { params: contract(options.params, "input") }),
      ...(options.body && { body: contract(options.body, "input") }),
      ...(options.query && { querystring: contract(options.query, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const routes: RoutesContribution = (context) => {
  const { app, auth } = context;
  managedShipmentRoutes(context);
  shipmentWorkflowRoutes(context);
  shipmentWorkflowBatchRoutes(context);
  const b = "/api/projects/:projectId/finance";
  const id = (params: { id?: string }) => z.uuid().parse(params.id);
  const projectId = (req: FastifyRequest) =>
    z.uuid().parse((req.params as { projectId: string }).projectId);
  const shippingOverviewQuery = z.object({ shipment: z.uuid().toLowerCase().optional() });
  const { $schema: _shippingOverviewSchema, ...shippingOverviewParams } = z.toJSONSchema(shippingOverviewQuery, { target: "draft-7", io: "input" });
  app.get(b + "/shipping", {
    schema: { querystring: shippingOverviewParams },
    validatorCompiler: () => (value) => ({ value }),
  }, (req) =>
    inFinance(auth, req, FINANCE_READ, (tx, scope) =>
      ship.shippingOverview(tx, scope, shippingOverviewQuery.parse(req.query).shipment),
    ),
  );
  app.get(b + "/shipping/deliveries/:id/parcel-lines", historyOptions(z.object({}), shipmentParcelLines), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_READ, (tx, scope, params) => parcelLinesForDelivery(tx, scope, id(params)));
  });
  const partnerHistory = b + "/shipping/partners/:id/history";
  app.get(
    partnerHistory,
    historyOptions(logisticsPartnerHistoryQuery, logisticsPartnerHistoryView),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        listLogisticsPartnerHistory(tx, s, id(p), req.query),
      );
    },
  );
  app.get(
    partnerHistory + "/:recordId",
    historyOptions(
      logisticsPartnerHistoryDetailQuery,
      logisticsPartnerHistoryDetailView,
    ),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) => {
        const { id, recordId } = historyDetailParams.parse(req.params);
        return getLogisticsPartnerHistoryDetail(tx, s, id, recordId, req.query);
      });
    },
  );
  app.post(b + "/shipping", (req) =>
    inFinance(auth, req, FINANCE_WRITE, async (tx, s) =>
      shipmentViewForOperator(s, await ship.createShipment(tx, s, req.body)),
    ),
  );
  app.post(b + "/shipping/:id/book", async (req) => {
    const s = await scopeFor(auth, req, projectId(req), FINANCE_WRITE);
    return jsonSafe(
      shipmentViewForOperator(
        s,
        await ship.bookShipment(s, id(req.params as { id: string })),
      ),
    );
  });
  app.post(b + "/shipping/:id/tracking", async (req) => {
    const s = await scopeFor(auth, req, projectId(req), FINANCE_WRITE);
    return jsonSafe(
      shipmentViewForOperator(
        s,
        await ship.syncTracking(s, id(req.params as { id: string })),
      ),
    );
  });
  app.get(
    b + "/shipping/:id/operation",
    historyOptions(z.object({}), shipmentOperationAssessment),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        ship.previewShipmentOperation(tx, s, id(p)),
      );
    },
  );
  app.get(b + "/shipping/:id/label", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const s = await scopeFor(auth, req, projectId(req), FINANCE_READ);
    const row = await scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireFinance(tx, s);
      return ship.shipmentLabel(tx, s, id(req.params as { id: string }));
    });
    if (!row.labelFileId) throw new DomainError("NOT_FOUND", 404);
    const expected = z.object({ labelFileId: z.uuid().toLowerCase().optional() })
      .parse(req.query).labelFileId;
    if (expected && row.labelFileId !== expected)
      throw new DomainError("SHIPPING_LABEL_CHANGED", 409);
    const file = await readFile(s, row.labelFileId);
    return reply
      .type("application/pdf")
      .header(
        "Content-Disposition",
        'attachment; filename="shipping-label.pdf"',
      )
      .send(Buffer.from(file.bytes));
  });
  const returnId = z.object({ id: z.uuid() });
  app.get(
    b + "/shipping/:id/returns",
    returnOptions(logisticsReturnContext, { params: returnId }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readReturnContext(tx, s, id(p)),
      );
    },
  );
  app.get(
    b + "/returns",
    returnOptions(logisticsReturnListView, { query: logisticsReturnListQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) =>
        listReturns(tx, s, req.query),
      );
    },
  );
  app.post(
    b + "/returns",
    returnOptions(logisticsReturnDetail, { body: logisticsReturnCreateInput }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        createPositionReturn(tx, s, req.body),
      );
    },
  );
  app.get(
    b + "/returns/:id",
    returnOptions(logisticsReturnDetail, { params: returnId }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readReturnDetail(tx, s, id(p)),
      );
    },
  );
  app.post(
    b + "/returns/:id/receipts",
    returnOptions(logisticsReturnReceipt, {
      params: returnId,
      body: logisticsReturnReceiptInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        recordReturnReceipt(tx, s, id(p), req.body),
      );
    },
  );
  app.post(
    b + "/returns/:id/dispositions",
    returnOptions(logisticsReturnDisposition, {
      params: returnId,
      body: logisticsReturnDispositionInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        recordReturnDisposition(tx, s, id(p), req.body),
      );
    },
  );
  app.get(
    b + "/returns/:id/replacements",
    returnOptions(customerReplacementContext, { params: returnId }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readReturnReplacementContext(tx, s, id(p)),
      );
    },
  );
  app.post(
    b + "/returns/:id/replacements/preview",
    returnOptions(customerReplacementPreview, {
      params: returnId,
      body: customerReplacementProposal,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        previewReturnReplacement(tx, s, id(p), req.body),
      );
    },
  );
  app.post(
    b + "/returns/:id/replacements",
    returnOptions(customerReplacement, {
      params: returnId,
      body: customerReplacementApproval,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        approveReturnReplacement(tx, s, id(p), req.body),
      );
    },
  );
  app.post(b + "/shipping/:id/returns", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      ship.createReturn(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/returns/:id/receive", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) => {
      wholeReturnConfirmation.parse(req.body);
      return receiveReturn(tx, s, id(p));
    }),
  );
  app.post(
    b + "/shipping/:id/reconcile",
    { config: { orbitModuleRecovery: "external.reconcile" } },
    async (req) => {
      const s = await scopeFor(auth, req, projectId(req), FINANCE_WRITE);
      return jsonSafe(
        shipmentViewForOperator(
          s,
          await ship.reconcileShipment(s, id(req.params as { id: string })),
        ),
      );
    },
  );
};
