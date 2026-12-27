import { z } from "zod";
import {
  erpWorkflowApprovalPreview,
  erpWorkflowApproveInput,
  erpWorkflowDefinitionInput,
  erpWorkflowDefinitionList,
  erpWorkflowDefinitionUpdateInput,
  erpWorkflowDefinitionView,
  erpWorkflowId,
  erpWorkflowRunDetail,
  erpWorkflowRunList,
  erpWorkflowRunMutationInput,
  erpWorkflowSimulationInput,
  erpWorkflowSimulationView,
  erpWorkflowStartInput,
  erpWorkflowStartView,
  erpWorkflowVersionInput,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../platform/shared.ts";
import { inModule } from "../sales/http.ts";
import { READ, SETTINGS, WRITE } from "../sales/permissions.ts";
import { simulateErpWorkflowAction } from "./actions.ts";
import {
  activeVersion,
  changeDefinitionState,
  definitionView,
  findDefinition,
  listDefinitions,
  requireErpWorkflows,
  saveDefinition,
} from "./definitions.ts";
import {
  approvalPreview,
  changeRun,
  listRuns,
  runDetail,
  startRuns,
} from "./runs.ts";
import { matchesConditions, resolveWorkflowSubject } from "./subjects.ts";

const project = z.object({ projectId: erpWorkflowId });
const record = project.extend({ id: erpWorkflowId });
const orderQuery = z.strictObject({ orderId: erpWorkflowId.optional() });
const readOnly = { readOnly: true } as const;

function options(
  view: z.ZodType,
  params: z.ZodType,
  parts: { body?: z.ZodType; query?: z.ZodType } = {},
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
      params: contract(params, "input"),
      ...(parts.body && { body: contract(parts.body, "input") }),
      ...(parts.query && { querystring: contract(parts.query, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const erpWorkflowRoutes: RoutesContribution = ({ app, auth }) => {
  const definitions = "/api/projects/:projectId/erp/workflows";
  const runs = "/api/projects/:projectId/erp/workflow-runs";

  app.get(
    definitions,
    options(erpWorkflowDefinitionList, project),
    (req, reply) => {
      requireErpWorkflows();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, s) => listDefinitions(tx, s, can(s, SETTINGS)),
        readOnly,
      );
    },
  );
  app.post(
    definitions,
    options(erpWorkflowDefinitionView, project, {
      body: erpWorkflowDefinitionInput,
    }),
    (req) => {
      requireErpWorkflows();
      return inModule(auth, req, SETTINGS, (tx, s) =>
        saveDefinition(tx, s, erpWorkflowDefinitionInput.parse(req.body)),
      );
    },
  );
  app.get(
    `${definitions}/:id`,
    options(erpWorkflowDefinitionView, record),
    (req, reply) => {
      requireErpWorkflows();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        async (tx, s) => {
          const row = await findDefinition(tx, s, record.parse(req.params).id);
          if (can(s, SETTINGS)) return definitionView(row);
          if (!row.activeVersionId) throw new DomainError("NOT_FOUND", 404);
          return definitionView(row, (await activeVersion(tx, s, row)).config);
        },
        readOnly,
      );
    },
  );
  app.patch(
    `${definitions}/:id`,
    options(erpWorkflowDefinitionView, record, {
      body: erpWorkflowDefinitionUpdateInput,
    }),
    (req) => {
      requireErpWorkflows();
      return inModule(auth, req, SETTINGS, (tx, s) => {
        const { name, config, expectedVersion } =
          erpWorkflowDefinitionUpdateInput.parse(req.body);
        return saveDefinition(
          tx,
          s,
          { name, config },
          { id: record.parse(req.params).id, expectedVersion },
        );
      });
    },
  );
  for (const operation of ["publish", "pause"] as const) {
    app.post(
      `${definitions}/:id/${operation}`,
      options(erpWorkflowDefinitionView, record, {
        body: erpWorkflowVersionInput,
      }),
      (req) => {
        requireErpWorkflows();
        return inModule(auth, req, SETTINGS, (tx, s) =>
          changeDefinitionState(
            tx,
            s,
            record.parse(req.params).id,
            erpWorkflowVersionInput.parse(req.body).expectedVersion,
            operation === "publish",
          ),
        );
      },
    );
  }
  app.post(
    `${definitions}/simulate`,
    options(erpWorkflowSimulationView, project, {
      body: erpWorkflowSimulationInput,
    }),
    (req) => {
      requireErpWorkflows();
      return inModule(
        auth,
        req,
        SETTINGS,
        async (tx, s) => {
          const { config, orderId, deliveryId } =
            erpWorkflowSimulationInput.parse(req.body);
          const subject =
            orderId &&
            (await resolveWorkflowSubject(
              tx,
              s,
              { orderId, deliveryId },
              config.steps.some(({ action }) => action !== "review_order") &&
                !config.steps.some(({ action }) => action === "book_delivery"),
            ));
          if (orderId && !subject) throw new DomainError("NOT_FOUND", 404);
          const refs = subject ? subject.refs : {};
          const matches = await matchesConditions(tx, s, config, refs);
          const steps = [];
          for (const step of config.steps) {
            try {
              const outcome = await simulateErpWorkflowAction(tx, s, {
                action: step.action,
                config: step,
                refs,
                effectKey: "00000000-0000-8000-8000-000000000000",
                trigger: config.trigger === "manual" ? "manual" : "event",
                allowAutomaticBooking: config.allowAutomaticBooking,
              });
              const state =
                outcome.state === "succeeded"
                  ? "ready"
                  : outcome.state === "reconcile"
                    ? "reconcile_required"
                    : outcome.approvalHash ||
                        outcome.code?.startsWith(
                          "ERP_WORKFLOW_FINANCE_APPROVER",
                        )
                      ? "approval_required"
                      : "waiting";
              steps.push({
                action: step.action,
                state,
                errorCode: outcome.code ?? null,
              });
            } catch (error) {
              if (!(error instanceof DomainError)) throw error;
              steps.push({
                action: step.action,
                state: "waiting",
                errorCode: error.code,
              });
            }
          }
          return { matches, steps };
        },
        readOnly,
      );
    },
  );

  app.get(
    runs,
    options(erpWorkflowRunList, project, { query: orderQuery }),
    (req, reply) => {
      requireErpWorkflows();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, s) => listRuns(tx, s, orderQuery.parse(req.query).orderId),
        readOnly,
      );
    },
  );
  app.post(
    runs,
    options(erpWorkflowStartView, project, { body: erpWorkflowStartInput }),
    (req) => {
      requireErpWorkflows();
      return inModule(auth, req, WRITE, (tx, s) =>
        startRuns(tx, s, erpWorkflowStartInput.parse(req.body)),
      );
    },
  );
  app.get(
    `${runs}/:id`,
    options(erpWorkflowRunDetail, record),
    (req, reply) => {
      requireErpWorkflows();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, s) => runDetail(tx, s, record.parse(req.params).id),
        readOnly,
      );
    },
  );
  app.get(
    `${runs}/:id/approval-preview`,
    options(erpWorkflowApprovalPreview, record),
    (req, reply) => {
      requireErpWorkflows();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        WRITE,
        (tx, s) => approvalPreview(tx, s, record.parse(req.params).id),
        readOnly,
      );
    },
  );
  for (const operation of ["approve", "resume", "cancel"] as const) {
    const body =
      operation === "approve"
        ? erpWorkflowApproveInput
        : erpWorkflowRunMutationInput;
    app.post(
      `${runs}/:id/${operation}`,
      options(erpWorkflowRunDetail, record, { body }),
      (req) => {
        requireErpWorkflows();
        return inModule(auth, req, WRITE, (tx, s) => {
          const input = body.parse(req.body);
          const approvalHash =
            "approvalHash" in input && typeof input.approvalHash === "string"
              ? input.approvalHash
              : undefined;
          return changeRun(
            tx,
            s,
            record.parse(req.params).id,
            input.expectedRevision,
            operation,
            approvalHash,
          );
        });
      },
    );
  }
};
