import { randomUUID } from "node:crypto";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import {
  erpWorkflowConfig,
  erpWorkflowDiagnostics,
  isErpWorkflowGuided,
  type ErpWorkflowConfig,
  type ErpWorkflowGuidedNode,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { erpWorkflowsEnabled } from "../../platform/events/erp-workflow-events.ts";
import { requireModule } from "../sales/gate.ts";
import { documentOutputEnabled } from "./output/access.ts";
import { validateOutputRuleReference } from "./output/rules.ts";
import { WRITE } from "../sales/permissions.ts";

export const tenant = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
export const json = (value: object) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export function requireErpWorkflows() {
  if (!erpWorkflowsEnabled()) throw new DomainError("NOT_FOUND", 404);
}

export function requireWorkflowDesigner() {
  if (loadConfig().ORBIT_ERP_WORKFLOW_DESIGNER !== "true") {
    throw new DomainError("ERP_WORKFLOW_DESIGNER_DISABLED", 404);
  }
}

export async function requireRunningProject(tx: DbTx, s: Scope) {
  const project = await tx.project.findFirst({
    where: { id: s.projectId, workspaceId: s.workspaceId, kind: "project" },
    select: { paused: true },
  });
  if (!project) throw new DomainError("NOT_FOUND", 404);
  if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
}

export async function workflowActor(tx: DbTx, s: Scope, actorId: string) {
  const actor = await actorScope(s.workspaceId, s.projectId, actorId);
  if (!actor) throw new DomainError("ERP_WORKFLOW_ACTOR_UNAVAILABLE", 403);
  const sales = moduleScope(actor, "sales");
  authorize(sales, WRITE);
  await requireModule(tx, sales);
  return sales;
}

export async function findDefinition(tx: DbTx, s: Scope, id: string) {
  const row = await tx.erpWorkflowDefinition.findFirst({
    where: { ...tenant(s), id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function activeVersion(
  tx: DbTx,
  s: Scope,
  definition: Awaited<ReturnType<typeof findDefinition>>,
) {
  if (!definition.activeVersionId)
    throw new DomainError("ERP_WORKFLOW_PAUSED", 409);
  return tx.erpWorkflowVersion.findFirstOrThrow({
    where: {
      ...tenant(s),
      id: definition.activeVersionId,
      definitionId: definition.id,
    },
  });
}

function versionMatches(current: number, expected: number) {
  if (current !== expected)
    throw new DomainError("ERP_WORKFLOW_VERSION_CONFLICT", 409);
}

export function definitionView(
  row: Awaited<ReturnType<typeof findDefinition>>,
  publishedConfig?: unknown,
) {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    activeVersionId: row.activeVersionId,
    config: erpWorkflowConfig.parse(publishedConfig ?? row.draftConfig),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listDefinitions(
  tx: DbTx,
  s: Scope,
  includeDrafts: boolean,
) {
  const rows = await tx.erpWorkflowDefinition.findMany({
    where: {
      ...tenant(s),
      ...(!includeDrafts && { activeVersionId: { not: null } }),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  if (includeDrafts) return { items: rows.map((row) => definitionView(row)) };
  const versions = await tx.erpWorkflowVersion.findMany({
    where: {
      ...tenant(s),
      id: {
        in: rows.flatMap((row) =>
          row.activeVersionId ? [row.activeVersionId] : [],
        ),
      },
    },
  });
  const configs = new Map(versions.map((row) => [row.id, row.config]));
  return {
    items: rows.flatMap((row) => {
      const config = row.activeVersionId && configs.get(row.activeVersionId);
      return config ? [definitionView(row, config)] : [];
    }),
  };
}

export async function saveDefinition(
  tx: DbTx,
  s: Scope,
  input: { name: string; config: ErpWorkflowConfig },
  update?: { id: string; expectedVersion: number },
) {
  if (isErpWorkflowGuided(input.config)) requireWorkflowDesigner();
  if (update)
    versionMatches(
      (await findDefinition(tx, s, update.id)).version,
      update.expectedVersion,
    );
  const saved = update
    ? await tx.erpWorkflowDefinition.update({
        where: { id: update.id },
        data: {
          name: input.name,
          draftConfig: json(input.config),
          version: { increment: 1 },
        },
      })
    : await tx.erpWorkflowDefinition.create({
        data: {
          ...tenant(s),
          id: randomUUID(),
          name: input.name,
          draftConfig: json(input.config),
          createdBy: s.userId,
        },
      });
  await audit(tx, s, "sales.erp_workflow.draft_saved", saved.id, {
    version: saved.version,
  });
  return definitionView(saved);
}

function configuredActions(
  nodes: ErpWorkflowGuidedNode[],
): ErpWorkflowGuidedNode[] {
  return nodes.flatMap((node) =>
    node.kind === "action"
      ? [node]
      : [...configuredActions(node.yes), ...configuredActions(node.no)],
  );
}

async function validateDocumentOutput(
  tx: DbTx,
  s: Scope,
  config: ErpWorkflowConfig,
) {
  const steps = isErpWorkflowGuided(config)
    ? configuredActions(config.nodes).flatMap((node) =>
        node.kind === "action" ? [node.step] : [],
      )
    : config.steps;
  for (const step of steps) {
    const usesPrintQueue = [
      "print_confirmation",
      "print_pick_list",
      "print_invoice",
    ].includes(step.action);
    const needsRule = ["email_confirmation", "email_delivery"].includes(
      step.action,
    );
    if (!step.print && !step.outputRuleId && !usesPrintQueue && !needsRule)
      continue;
    if (!documentOutputEnabled())
      throw new DomainError("ERP_WORKFLOW_OUTPUT_DISABLED", 409);
    if (usesPrintQueue && !step.print)
      throw new DomainError("ERP_WORKFLOW_OUTPUT_LOCATION_REQUIRED", 409);
    if (needsRule && !step.outputRuleId)
      throw new DomainError("ERP_OUTPUT_RULE_REQUIRED", 409);
    if (step.outputRuleId)
      await validateOutputRuleReference(tx, s, step.outputRuleId, step.action);
  }
}

export async function changeDefinitionState(
  tx: DbTx,
  s: Scope,
  id: string,
  expected: number,
  publish: boolean,
) {
  const definition = await findDefinition(tx, s, id);
  versionMatches(definition.version, expected);
  let activeVersionId: string | null = null;
  if (publish) {
    await requireRunningProject(tx, s);
    const config = erpWorkflowConfig.parse(definition.draftConfig);
    if (isErpWorkflowGuided(config)) {
      requireWorkflowDesigner();
      if (
        erpWorkflowDiagnostics(config).some(
          ({ severity }) => severity === "error",
        )
      ) {
        throw new DomainError("ERP_WORKFLOW_DESIGN_INVALID", 422);
      }
    }
    await validateDocumentOutput(tx, s, config);
    const actorId = s.userId;
    await workflowActor(tx, s, actorId);
    const version = await tx.erpWorkflowVersion.create({
      data: {
        ...tenant(s),
        id: randomUUID(),
        definitionId: id,
        version: definition.version,
        config: json(config),
        actorId,
      },
    });
    activeVersionId = version.id;
  }
  const changed = await tx.erpWorkflowDefinition.update({
    where: { id },
    data: { activeVersionId, version: { increment: 1 } },
  });
  await audit(
    tx,
    s,
    publish ? "sales.erp_workflow.published" : "sales.erp_workflow.paused",
    id,
    {
      version: changed.version,
      activeVersionId,
    },
  );
  return definitionView(changed);
}
