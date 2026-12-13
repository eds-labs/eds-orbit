import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createActionRequest,
  type RequestedBy,
} from "../../platform/governance/action-requests.ts";
import {
  availableHandoffs,
  handOff,
} from "../../platform/handoffs/handoffs.ts";
import { createLink } from "../../platform/links/links.ts";
import type { LinkTypeDef } from "../../platform/links/types.ts";
import {
  SEO_READ_SCOPE,
  SEO_WRITE_SCOPE,
  WORK_SCOPE,
} from "../../platform/mcp/scopes.ts";
import { approvedOperation } from "../../platform/tasks/operation-tools.ts";
import { data, DomainError, hash } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoTenant } from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { strategyId } from "./strategy-contract.ts";
import { recordMeasureEvent, strategyMeasure } from "./strategy-measures.ts";

const target = "work.task_from_seo";
const type = "seo.strategy_measure";
const originLink = (scope: Scope, websiteId: string) =>
  "/p/" + scope.projectId + "/seo/measures?website=" + websiteId;

export const strategyMeasureLink: LinkTypeDef = {
  label: { en: "SEO measure", de: "SEO-Maßnahme" },
  linkPermission: SEO_READ,
  hideUnresolved: true,
  acceptsPair({ source, target, relation }) {
    return (
      source.type === "work.task" &&
      target.type === type &&
      relation === "implements"
    );
  },
  async resolve(tx, scope, ids) {
    await requireSeoAccess(tx, scope, SEO_READ);
    const rows = await tx.seoStrategyMeasure.findMany({
      where: {
        ...seoTenant(scope),
        id: { in: [...ids] },
        website: { archivedAt: null },
      },
      select: { id: true, websiteId: true, title: true, status: true },
    });
    return new Map(
      rows.map((row) => [
        row.id,
        {
          title: row.title,
          status: row.status,
          href: originLink(scope, row.websiteId),
          sensitive: true,
        },
      ]),
    );
  },
};
async function workProposalContext(tx: DbTx, scope: Scope, id: string) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const measure = await strategyMeasure(tx, scope, id);
  const from = { type, id };
  if (
    !(await availableHandoffs(tx, scope, from.type)).some(
      ({ key }) => key === target,
    )
  )
    throw new DomainError("SEO_WORK_HANDOFF_UNAVAILABLE", 403);
  const description = [
    measure.description,
    measure.expectedEffect,
    measure.landingUrl,
    originLink(scope, measure.websiteId),
  ]
    .filter(Boolean)
    .join("\n\n");
  const brief = { title: measure.title, description };
  const existing = measure.recommendationId
    ? await tx.seoRecommendation.findFirst({
        where: {
          ...seoTenant(scope),
          websiteId: measure.websiteId,
          id: measure.recommendationId,
        },
        select: { id: true, taskId: true },
      })
    : null;
  return {
    measure,
    from,
    brief,
    existing,
    fingerprint: hash([
      from,
      brief,
      measure.ownerUserId,
      measure.status,
      existing?.taskId,
    ]),
  };
}

export const strategyTaskOperation = approvedOperation({
  name: "seo_strategy_task_propose",
  module: "seo",
  feature: "seo",
  permission: SEO_MANAGE,
  riskClass: "W0",
  policyRequired: false,
  mcpProjectRequired: true,
  mcpScopes: [SEO_READ_SCOPE, SEO_WRITE_SCOPE, WORK_SCOPE],
  description:
    "Propose one internal Work task linked to the saved SEO measure. Linking or creating it requires approval in Orbit.",
  agent: {
    title: {
      en: "Propose task for SEO measure",
      de: "Aufgabe für SEO-Maßnahme vorschlagen",
    },
    summary: {
      en: "Queue an approval for one linked Work task.",
      de: "Beantragt die Freigabe einer verknüpften Work-Aufgabe.",
    },
    cost: "none",
  },
  input: strategyId,
  summary: ({ id }, context) => ({
    measureId: id,
    operation: {
      websiteId: context?.websiteId,
      title: context?.title,
      description: context?.description,
    },
  }),
  async approvalContext(tx, scope, { id }) {
    const proposal = await workProposalContext(tx, scope, id);
    return {
      fingerprint: proposal.fingerprint,
      websiteId: proposal.measure.websiteId,
      ...proposal.brief,
    };
  },
  async revalidateContext(tx, scope, { id }, saved) {
    const expected =
      typeof saved === "object" && saved !== null && "fingerprint" in saved
        ? saved.fingerprint
        : null;
    if ((await workProposalContext(tx, scope, id)).fingerprint !== expected)
      throw new DomainError("SEO_APPROVAL_SOURCE_CHANGED", 409);
  },
  async run(tx, scope, { id }, requester?: RequestedBy) {
    const { measure, from, brief, existing } = await workProposalContext(
      tx,
      scope,
      id,
    );
    if (measure.taskId) return { taskId: measure.taskId, created: false };
    const by = {
      kind:
        requester?.kind === "mcp"
          ? "mcp"
          : requester?.kind === "agent"
            ? "agent"
            : "user",
      id: scope.userId,
    } as const;
    let taskId = existing?.taskId;
    if (taskId) {
      await createLink(
        tx,
        scope,
        {
          source: { type: "work.task", id: taskId },
          target: from,
          relation: "implements",
        },
        by,
      );
    } else {
      taskId = (await handOff(tx, scope, target, from, brief, by)).target.id;
      if (existing)
        await tx.seoRecommendation.update({
          where: { id: existing.id },
          data: { taskId },
        });
    }
    const status = measure.status === "proposed" ? "planned" : measure.status;
    const linked = await tx.seoStrategyMeasure.update({
      where: { id },
      data: { taskId, status },
    });
    await recordMeasureEvent(tx, scope, linked, "task_linked", "task", {
      taskId,
    });
    if (status !== measure.status)
      await recordMeasureEvent(
        tx,
        scope,
        linked,
        "status_changed",
        "status:planned",
        { from: measure.status, to: status },
      );
    return { taskId, created: !existing?.taskId };
  },
});

export async function proposeStrategyTask(tx: DbTx, scope: Scope, id: string) {
  const { measure, fingerprint, brief } = await workProposalContext(
    tx,
    scope,
    id,
  );
  if (measure.taskId)
    return { actionRequestId: null, taskId: measure.taskId, status: "linked" };
  const actionType = strategyTaskOperation.actionType;
  const key = hash([scope.userId, id, fingerprint]);
  const rows = await tx.entity.findMany({
    where: {
      ...seoTenant(scope),
      kind: "action_requests",
      AND: [
        { data: { path: ["actionType"], equals: actionType } },
        { data: { path: ["status"], equals: "pending" } },
        { data: { path: ["payload", "idempotencyKey"], equals: key } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 3,
  });
  const pending = rows.find(
    (row) => Date.parse(data(row).expiresAt) > Date.now(),
  );
  const request =
    pending ??
    (await createActionRequest(tx, scope, {
      actionType,
      requestedBy: { kind: "user", userId: scope.userId },
      payload: {
        actorId: scope.userId,
        args: { id },
        idempotencyKey: key,
        ceilingMicros: 0,
        approvalContext: {
          fingerprint,
          websiteId: measure.websiteId,
          ...brief,
        },
      },
    }));
  return { actionRequestId: request.id, taskId: null, status: "pending" };
}
