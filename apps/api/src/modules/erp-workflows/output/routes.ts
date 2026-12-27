import { z } from "zod";
import { scopedRead, withSavepoint } from "../../../../../../packages/db/src/index.ts";
import {
  outputId,
  outputRuleInput,
  outputRuleState,
  outputRuleView,
  printAck,
  printClaim,
  printJobView,
  printReconcile,
  printReprint,
  printRequest,
  printRouteInput,
  printRouteUpdate,
  printRouteView,
} from "../../../../../../packages/schemas/src/erp-document-output.ts";
import { contentDisposition } from "../../../platform/files/routes.ts";
import type { RoutesContribution } from "../../../platform/http/routes.ts";
import { scopeFor } from "../../../platform/tenancy/auth.ts";
import { authorize } from "../../../platform/tenancy/permissions.ts";
import { assertFinanceWorkflowConfirmation } from "../../finance/contract.ts";
import { listApprovedInvoiceIssuers } from "../../sales/invoice-issuance.ts";
import { listSalesDocumentSenders } from "../../sales/document-dispatch.ts";
import { salesShippingMethodOptions } from "../../sales/delivery-details.ts";
import { requireModule } from "../../sales/gate.ts";
import { inModule } from "../../sales/http.ts";
import { READ, SETTINGS, WRITE } from "../../sales/permissions.ts";
import { requireRunningProject } from "../definitions.ts";
import { requireDocumentOutput } from "./access.ts";
import { wakePrintedRuns } from "./print-wake.ts";
import {
  acknowledgePrint,
  claimPrint,
  inspectPrintJob,
  listPrintJobs,
  listPrintRoutes,
  queuePrint,
  readPrintPdf,
  reconcilePrint,
  refreshPrintRouting,
  reprint,
  savePrintRoute,
} from "./print.ts";
import {
  createOutputRule,
  listOutputRules,
  setOutputRuleState,
} from "./rules.ts";

const project = z.object({ projectId: outputId });
const record = project.extend({ id: outputId });
const cursor = z.object({
  before: z.iso.datetime().optional(),
  jobId: outputId.optional(),
});
const ruleCatalog = z.object({
  id: outputId,
  name: z.string(),
  action: z.string(),
  active: z.boolean(),
});
const choice = z.object({ id: outputId, label: z.string() });
const ruleOptions = z.object({
  issuers: z.array(choice),
  senders: z.array(choice),
  shippingMethods: z.array(choice),
});
const readonly = { readOnly: true } as const;

function options(
  response: z.ZodType,
  params: z.ZodType,
  body?: z.ZodType,
  query?: z.ZodType,
) {
  function schema(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...contract } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
    });
    return contract;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      params: schema(params, "input"),
      ...(body && { body: schema(body, "input") }),
      ...(query && { querystring: schema(query, "input") }),
      response: { 200: schema(response, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const erpDocumentOutputRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/erp/document-output";
  app.get(
    base + "/jobs",
    options(z.array(printJobView), project, undefined, cursor),
    (req, reply) => {
      requireDocumentOutput();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        async (tx, s) => {
          const { before, jobId } = cursor.parse(req.query);
          return jobId
            ? [await inspectPrintJob(tx, s, jobId)]
            : listPrintJobs(tx, s, before ? new Date(before) : undefined);
        },
        readonly,
      );
    },
  );
  app.post(
    base + "/jobs",
    options(printJobView, project, printRequest),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, WRITE, async (tx, s) => {
        const { requestId, kind, sourceId, ...location } = printRequest.parse(
          req.body,
        );
        await requireRunningProject(tx, s);
        const [job] = await queuePrint(tx, s, `manual:${requestId}`, location, [
          { kind, sourceId },
        ]);
        return job;
      });
    },
  );
  app.get(
    base + "/jobs/:id/pdf",
    {
      config: { openApiResponse: "declared" as const },
      schema: {
        params: options(printJobView, record).schema.params,
        produces: ["application/pdf"],
        response: { 200: { type: "string", format: "binary" } },
      },
    },
    async (req, reply) => {
      requireDocumentOutput();
      const { id, projectId } = record.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, READ);
      const file = await scopedRead(
        scope.workspaceId,
        scope.projectId,
        async (tx) => {
          await requireModule(tx, scope);
          return readPrintPdf(tx, scope, id);
        },
      );
      return reply
        .type("application/pdf")
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          contentDisposition("inline", file.filename),
        )
        .send(file.bytes);
    },
  );
  app.post(
    base + "/jobs/:id/refresh-routing",
    options(printJobView, record),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, WRITE, async (tx, s) => {
        await requireRunningProject(tx, s);
        return refreshPrintRouting(tx, s, record.parse(req.params).id);
      });
    },
  );
  app.post(
    base + "/jobs/:id/claim",
    options(printJobView, record, printClaim),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, WRITE, async (tx, s) => {
        const id = record.parse(req.params).id;
        const input = printClaim.parse(req.body);
        await requireRunningProject(tx, s);
        if (input.executor === "test") authorize(s, SETTINGS);
        return claimPrint(tx, s, id, input);
      });
    },
  );
  app.post(
    base + "/jobs/:id/ack",
    options(printJobView, record, printAck),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, WRITE, async (tx, s) => {
        const job = await acknowledgePrint(
          tx,
          s,
          record.parse(req.params).id,
          printAck.parse(req.body),
        );
        if (job.state === "accepted" || job.state === "printed") {
          await withSavepoint(
            tx,
            () => wakePrintedRuns(tx, s, job.id),
            () => {
              // Keep the durable acknowledgment. The periodic worker can resume the run.
              req.log.warn({ printJobId: job.id }, "Workflow print wake deferred");
            },
          );
        }
        return job;
      });
    },
  );
  app.post(
    base + "/jobs/:id/reconcile",
    options(printJobView, record, printReconcile),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, SETTINGS, (tx, s) =>
        reconcilePrint(
          tx,
          s,
          record.parse(req.params).id,
          printReconcile.parse(req.body),
        ),
      );
    },
  );
  app.post(
    base + "/jobs/:id/reprint",
    options(printJobView, record, printReprint),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, WRITE, async (tx, s) => {
        const { requestId, reason } = printReprint.parse(req.body);
        await requireRunningProject(tx, s);
        return reprint(tx, s, record.parse(req.params).id, requestId, reason);
      });
    },
  );
  app.get(
    base + "/routes",
    options(z.array(printRouteView), project),
    (req, reply) => {
      requireDocumentOutput();
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, listPrintRoutes, readonly);
    },
  );
  app.post(
    base + "/routes",
    options(printRouteView, project, printRouteInput),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, SETTINGS, async (tx, s) => {
        await requireRunningProject(tx, s);
        return savePrintRoute(tx, s, printRouteInput.parse(req.body));
      });
    },
  );
  app.patch(
    base + "/routes/:id",
    options(printRouteView, record, printRouteUpdate),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, SETTINGS, async (tx, s) => {
        const { route, expectedRevision } = printRouteUpdate.parse(req.body);
        await requireRunningProject(tx, s);
        return savePrintRoute(tx, s, route, {
          id: record.parse(req.params).id,
          expectedRevision,
        });
      });
    },
  );
  app.get(
    base + "/rule-catalog",
    options(z.array(ruleCatalog), project),
    (req, reply) => {
      requireDocumentOutput();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        SETTINGS,
        async (tx, s) =>
          (await listOutputRules(tx, s)).map(({ id, active, rule }) => ({
            id,
            active,
            name: rule.name,
            action: rule.action,
          })),
        readonly,
      );
    },
  );
  app.get(
    base + "/rule-options",
    options(ruleOptions, project),
    (req, reply) => {
      requireDocumentOutput();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        SETTINGS,
        async (tx, s) => {
          await assertFinanceWorkflowConfirmation(tx, s);
          const [issuers, senders, shipping] = await Promise.all([
            listApprovedInvoiceIssuers(tx, s),
            listSalesDocumentSenders(tx, s),
            salesShippingMethodOptions(tx, s),
          ]);
          return {
            issuers: issuers.map(({ id, name, releasedAt }) => ({
              id,
              label: `${name} · ${releasedAt.slice(0, 10)}`,
            })),
            senders: senders.map(({ id, address }) => ({ id, label: address })),
            shippingMethods: shipping.map(({ id, name }) => ({
              id,
              label: name,
            })),
          };
        },
        readonly,
      );
    },
  );
  app.get(
    base + "/rules",
    options(z.array(outputRuleView), project),
    (req, reply) => {
      requireDocumentOutput();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        SETTINGS,
        async (tx, s) => {
          await assertFinanceWorkflowConfirmation(tx, s);
          return listOutputRules(tx, s);
        },
        readonly,
      );
    },
  );
  app.post(
    base + "/rules",
    options(outputRuleView, project, outputRuleInput),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, SETTINGS, async (tx, s) => {
        await requireRunningProject(tx, s);
        return createOutputRule(tx, s, outputRuleInput.parse(req.body));
      });
    },
  );
  app.post(
    base + "/rules/:id/state",
    options(outputRuleView, record, outputRuleState),
    (req) => {
      requireDocumentOutput();
      return inModule(auth, req, SETTINGS, async (tx, s) => {
        const { expectedRevision, active } = outputRuleState.parse(req.body);
        if (active) await requireRunningProject(tx, s);
        return setOutputRuleState(
          tx,
          s,
          record.parse(req.params).id,
          expectedRevision,
          active,
        );
      });
    },
  );
};
