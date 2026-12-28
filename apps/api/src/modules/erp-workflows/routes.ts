import { z } from "zod";
import {
  erpWorkflowApprovalPreview,
  erpWorkflowApproveInput,
  erpWorkflowCatalog,
  erpWorkflowDefinitionInput,
  erpWorkflowDefinitionList,
  erpWorkflowDefinitionUpdateInput,
  erpWorkflowDefinitionView,
  erpWorkflowGuidedConfig,
  erpWorkflowId,
  erpWorkflowRunDetail,
  erpWorkflowRunList,
  erpWorkflowRunMutationInput,
  erpWorkflowSimulationInput,
  erpWorkflowSimulationView,
  erpWorkflowStartInput,
  erpWorkflowStartPreviewInput,
  erpWorkflowStartPreviewView,
  erpWorkflowStartView,
  erpWorkflowVersionInput,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../platform/shared.ts";
import { listWorkflowPaymentMethods } from "../finance/contract.ts";
import { salesShippingMethodOptions } from "../sales/delivery-details.ts";
import { inModule } from "../sales/http.ts";
import { READ, SETTINGS, WRITE } from "../sales/permissions.ts";
import {
  activeVersion,
  changeDefinitionState,
  definitionView,
  findDefinition,
  listDefinitions,
  requireErpWorkflows,
  requireWorkflowDesigner,
  saveDefinition,
} from "./definitions.ts";
import {
  approvalPreview,
  changeRun,
  listRuns,
  previewStartRuns,
  runDetail,
  startRuns,
} from "./runs.ts";
import { erpDocumentOutputRoutes } from "./output/routes.ts";
import { simulateWorkflow } from "./simulation.ts";

const project = z.object({ projectId: erpWorkflowId });
const record = project.extend({ id: erpWorkflowId });
const orderQuery = z.strictObject({ orderId: erpWorkflowId.optional() });
const readOnly = { readOnly: true } as const;
const guidedContractId = "OrbitErpWorkflowGuidedConfig";

function options(
  view: z.ZodType,
  params: z.ZodType,
  parts: { body?: z.ZodType; query?: z.ZodType } = {},
) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...schema } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
      override({ zodSchema, jsonSchema }) {
        if (zodSchema !== erpWorkflowGuidedConfig) return;
        for (const key of Object.keys(jsonSchema)) delete jsonSchema[key];
        jsonSchema.$ref = `${guidedContractId}#`;
      },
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

export const erpWorkflowRoutes: RoutesContribution = (context) => {
  const { app, auth } = context;
  erpDocumentOutputRoutes(context);
  const definitions = "/api/projects/:projectId/erp/workflows";
  const runs = "/api/projects/:projectId/erp/workflow-runs";

  const { $schema: _draft, ...guidedContract } = z.toJSONSchema(
    erpWorkflowGuidedConfig,
    { target: "draft-7" },
  );
  app.addSchema({
    ...guidedContract,
    $id: guidedContractId,
    title: guidedContractId,
  });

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
  app.get(
    `${definitions}/catalog`,
    options(erpWorkflowCatalog, project),
    (req, reply) => {
      requireErpWorkflows();
      requireWorkflowDesigner();
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        SETTINGS,
        async (tx, s) => {
          const [shipping, payments] = await Promise.all([
            salesShippingMethodOptions(tx, s),
            listWorkflowPaymentMethods(tx, s),
          ]);
          const option = ({ id, name }: { id: string; name: string }) => ({
            id,
            label: name,
          });
          return {
            shippingMethods: shipping.map(option),
            paymentMethods: payments.map(option),
          };
        },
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
        (tx, s) =>
          simulateWorkflow(tx, s, erpWorkflowSimulationInput.parse(req.body)),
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
    `${runs}/preview`,
    options(erpWorkflowStartPreviewView, project, { body: erpWorkflowStartPreviewInput }),
    (req) => {
      requireErpWorkflows();
      return inModule(auth, req, WRITE, (tx, s) =>
        previewStartRuns(tx, s, erpWorkflowStartPreviewInput.parse(req.body)), readOnly,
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
