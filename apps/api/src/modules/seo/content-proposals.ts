import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type {
  Actor,
  ObjectRef,
} from "../../../../../packages/module-contracts/src/index.ts";
import { emptyDoc } from "../../../../../packages/content-doc/src/index.ts";
import { z } from "zod";
import {
  requireCmsComposition,
  saveSeoMetadataDraft,
  submitOriginDraft,
} from "../cms/contract.ts";
import {
  createActionRequest,
  type RequestedBy,
} from "../../platform/governance/action-requests.ts";
import {
  availableHandoffs,
  handOff,
} from "../../platform/handoffs/handoffs.ts";
import {
  CMS_SCOPE,
  SEO_READ_SCOPE,
  WORK_SCOPE,
} from "../../platform/mcp/scopes.ts";
import type {
  LinkTypeDef,
  ResolvedObject,
} from "../../platform/links/types.ts";
import { approvedOperation } from "../../platform/tasks/operation-tools.ts";
import { data, DomainError, hash } from "../../shared.ts";
import {
  canReadSeoCmsRecommendation,
  matchingSeoCmsSite,
  readSeoContentFacts,
} from "./content-mapping.ts";
import { seoProviderId } from "./contract.ts";
import {
  currentSeoActor,
  DAY_MS,
  DEFAULT_SEO_PROVIDER,
  seoIdentity,
  seoTenant,
} from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { requireSeoProvider } from "./providers.ts";
import { seoPageUrl } from "./recommendation-rules.ts";

const workTarget = "work.task_from_seo";
const targetInput = {
  websiteId: z.uuid(),
  provider: seoProviderId.default(DEFAULT_SEO_PROVIDER),
};
export const seoTaskProposalInput = z.strictObject({
  ...targetInput,
  id: z.uuid(),
  auditRunId: z.uuid().optional(),
});
const proposalBase = {
  module: "seo",
  feature: "seo",
  permission: SEO_MANAGE,
  riskClass: "W0",
  mcpProjectRequired: true,
  policyRequired: false,
  requires: [],
} as const;

/** Stable across runs so approval retries and recurring crawl findings use one task. */
export function seoAuditFindingId(
  bindingId: string,
  finding: { code: string; url: string; evidence: Record<string, unknown> },
) {
  const value = hash([
    bindingId,
    finding.code,
    finding.url,
    finding.evidence.target ?? null,
  ]);
  const variant = ((Number.parseInt(value[16], 16) & 3) | 8).toString(16);
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-8${value.slice(13, 16)}-${variant}${value.slice(17, 20)}-${value.slice(20, 32)}`;
}

function auditFinding(result: unknown, id: string) {
  if (
    !result ||
    typeof result !== "object" ||
    !("findings" in result) ||
    !Array.isArray(result.findings)
  )
    return null;
  const found = result.findings.find(
    (item: unknown) =>
      item != null &&
      typeof item === "object" &&
      "id" in item &&
      item.id === id,
  );
  return auditFindingShape.safeParse(found).data ?? null;
}
const auditFindingShape = z.object({
  id: z.uuid(),
  code: z.string().regex(/^[A-Z0-9_]{1,70}$/),
  severity: z.enum(["error", "warning", "info"]),
  url: z.string().max(2048).nullable(),
});

async function permitProperty(
  tx: DbTx,
  actor: Scope,
  target: Awaited<ReturnType<typeof seoIdentity>>,
  verifyProvider: boolean,
) {
  const read = await requireSeoProvider(
    target.identity.provider,
  ).preparePropertyListing(tx, actor, target.binding.connectionId);
  if (
    verifyProvider &&
    !(await read()).some((p) => p.externalId === target.binding.propertyId)
  )
    throw new DomainError("SEO_PROPERTY_NOT_AVAILABLE", 404);
}

function retainedEvidence(days: number) {
  return {
    OR: [
      { containsKeyword: false },
      ...(days
        ? [
            {
              containsKeyword: true,
              lastDetectedAt: { gte: new Date(Date.now() - days * DAY_MS) },
            },
          ]
        : []),
    ],
  };
}

async function authorizeLinkedSeoRow(
  tx: DbTx,
  scope: Scope,
  row: { websiteId: string; provider: string; bindingId: string },
) {
  try {
    const target = await seoIdentity(tx, scope, row.websiteId, row.provider);
    if (target.identity.bindingId !== row.bindingId) return null;
    await permitProperty(tx, scope, target, false);
    return target;
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return null;
  }
}

export const seoLinkTypes = {
  recommendation: {
    label: { en: "SEO recommendation", de: "SEO-Empfehlung" },
    linkPermission: SEO_READ,
    async resolve(tx, scope, ids) {
      const rows = await tx.seoRecommendation.findMany({
        where: { ...seoTenant(scope), id: { in: [...ids] } },
        select: {
          id: true,
          websiteId: true,
          provider: true,
          bindingId: true,
          containsKeyword: true,
          lastDetectedAt: true,
          source: true,
          evidence: true,
        },
      });
      const out = new Map<string, ResolvedObject>();
      for (const row of rows) {
        const target = await authorizeLinkedSeoRow(tx, scope, row);
        if (
          !target ||
          (row.containsKeyword &&
            (!target.settings.keywordRetentionDays ||
              row.lastDetectedAt <
                new Date(
                  Date.now() - target.settings.keywordRetentionDays * DAY_MS,
                ))) ||
          !(await canReadSeoCmsRecommendation(
            tx,
            scope,
            target.site.url,
            target.settings.cmsSiteId,
            row,
          ))
        )
          continue;
        out.set(row.id, {
          title: "SEO recommendation",
          href: `/p/${scope.projectId}/seo/recommendations?website=${row.websiteId}&recommendation=${row.id}`,
        });
      }
      return out;
    },
  },
  audit_finding: {
    label: { en: "SEO audit finding", de: "SEO-Audit-Befund" },
    linkPermission: SEO_READ,
    async resolve(tx, scope, ids) {
      const out = new Map<string, ResolvedObject>();
      for (const id of ids) {
        const run = await tx.seoIntelligenceRun.findFirst({
          where: {
            ...seoTenant(scope),
            kind: "audit",
            result: { path: ["findings"], array_contains: [{ id }] },
          },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            websiteId: true,
            provider: true,
            bindingId: true,
            result: true,
          },
        });
        if (
          !run ||
          !auditFinding(run.result, id) ||
          !(await authorizeLinkedSeoRow(tx, scope, run))
        )
          continue;
        out.set(id, {
          title: "SEO audit finding",
          href: `/p/${scope.projectId}/seo/audits?website=${run.websiteId}&audit=${run.id}&finding=${id}`,
        });
      }
      return out;
    },
  },
} satisfies Record<string, LinkTypeDef>;

async function taskContext(
  tx: DbTx,
  scope: Scope,
  args: z.output<typeof seoTaskProposalInput>,
  verifyProvider = false,
) {
  const actor = await currentSeoActor(scope);
  const target = await seoIdentity(
    tx,
    actor,
    args.websiteId,
    args.provider,
    true,
  );
  const from: ObjectRef = {
    id: args.id,
    type: args.auditRunId ? "seo.audit_finding" : "seo.recommendation",
  };
  if (
    !(await availableHandoffs(tx, actor, from.type)).some(
      (item) => item.key === workTarget,
    )
  )
    throw new DomainError("SEO_WORK_HANDOFF_UNAVAILABLE", 403);
  await permitProperty(tx, actor, target, verifyProvider);
  let recommendationId: string | null = null;
  let url: string | null;
  let text: string;
  let title: string;
  let priority: "urgent" | "high" | "medium" | "low";
  if (args.auditRunId) {
    const run = await tx.seoIntelligenceRun.findFirst({
      where: { ...target.identity, id: args.auditRunId, kind: "audit" },
      select: { result: true },
    });
    const finding = auditFinding(run?.result, args.id);
    if (!finding) throw new DomainError("SEO_AUDIT_FINDING_NOT_FOUND", 404);
    url = finding.url && seoPageUrl(finding.url, target.site.url);
    title = `Review SEO audit finding: ${finding.code.replaceAll("_", " ").toLowerCase()}`;
    text =
      "Review the saved crawl evidence in Orbit and verify the correction on the affected page.";
    priority =
      finding.severity === "error"
        ? "high"
        : finding.severity === "warning"
          ? "medium"
          : "low";
  } else {
    const recommendation = await tx.seoRecommendation.findFirst({
      where: {
        ...target.identity,
        id: args.id,
        ...retainedEvidence(target.settings.keywordRetentionDays),
      },
      select: {
        id: true,
        url: true,
        evidence: true,
        priority: true,
        message: true,
        status: true,
        source: true,
        taskId: true,
      },
    });
    if (
      !recommendation ||
      !(await canReadSeoCmsRecommendation(
        tx,
        actor,
        target.site.url,
        target.settings.cmsSiteId,
        recommendation,
      ))
    )
      throw new DomainError("SEO_RECOMMENDATION_NOT_FOUND", 404);
    if (
      ["resolved", "dismissed"].includes(recommendation.status) &&
      !recommendation.taskId
    )
      throw new DomainError("SEO_RECOMMENDATION_CLOSED", 409);
    recommendationId = recommendation.id;
    url = recommendation.url && seoPageUrl(recommendation.url, target.site.url);
    const rule = z
      .object({ rule: z.string().regex(/^[a-z0-9_]{1,70}$/) })
      .safeParse(recommendation.evidence).data?.rule;
    title = rule
      ? `Review SEO recommendation: ${rule.replaceAll("_", " ")}`
      : "Review SEO recommendation";
    text = recommendation.message;
    priority =
      recommendation.priority === "critical"
        ? "urgent"
        : z.enum(["high", "medium", "low"]).parse(recommendation.priority);
  }
  const existing = await tx.objectLink.findFirst({
    where: {
      ...seoTenant(actor),
      sourceType: "work.task",
      targetType: from.type,
      targetId: from.id,
      relation: "implements",
    },
    select: { sourceId: true },
  });
  const brief = {
    title,
    priority,
    description: text + (url ? `\n\nAffected URL: ${url}` : ""),
  };
  return {
    actor,
    from,
    recommendationId,
    brief,
    taskId: existing?.sourceId ?? null,
    fingerprint: hash({ binding: target.identity.bindingId, from, brief }),
  };
}

export async function startSeoTaskFromProposal(
  tx: DbTx,
  scope: Scope,
  args: z.output<typeof seoTaskProposalInput>,
  requester?: RequestedBy,
) {
  const { actor, from, brief, recommendationId, taskId } = await taskContext(
    tx,
    scope,
    args,
    true,
  );
  if (taskId) return { taskId, created: false };
  const by: Actor = {
    kind:
      requester?.kind === "mcp"
        ? "mcp"
        : requester?.kind === "agent"
          ? "agent"
          : "user",
    id: actor.userId,
  };
  const result = await handOff(tx, actor, workTarget, from, brief, by);
  if (recommendationId)
    await tx.seoRecommendation.update({
      where: { id: recommendationId },
      data: { taskId: result.target.id },
    });
  return { taskId: result.target.id, created: true };
}

export const seoTaskProposeOperation = approvedOperation({
  ...proposalBase,
  name: "seo_task_propose",
  description:
    "Propose one internal Work task from a saved SEO recommendation or audit finding. Include auditRunId only for an audit finding. The task uses the selected evidence and requires approval.",
  mcpScopes: [SEO_READ_SCOPE, "orbit:seo.write", WORK_SCOPE],
  agent: {
    title: { en: "Propose SEO task", de: "SEO-Aufgabe vorschlagen" },
    summary: {
      en: "Propose a Work task from saved SEO evidence.",
      de: "Schlägt eine Work-Aufgabe aus gespeicherten SEO-Befunden vor.",
    },
  },
  input: seoTaskProposalInput,
  summary: ({ id, auditRunId }) => ({ sourceId: id, auditRunId }),
  async approvalContext(tx, scope, args) {
    return (await taskContext(tx, scope, args)).fingerprint;
  },
  async revalidateContext(tx, scope, args, saved) {
    if ((await taskContext(tx, scope, args)).fingerprint !== saved)
      throw new DomainError("SEO_APPROVAL_SOURCE_CHANGED", 409);
  },
  run: startSeoTaskFromProposal,
});

/** The dashboard uses the same exact ActionRequest as the assistant and MCP. */
export async function requestSeoTaskFromUi(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  const args = seoTaskProposalInput.parse(raw);
  const context = await taskContext(tx, scope, args);
  if (context.taskId) return { requestId: null, taskId: context.taskId };
  const actionType = seoTaskProposeOperation.actionType;
  const key = hash([context.actor.userId, args, context.fingerprint]);
  const previous = await tx.entity.findMany({
    where: {
      projectId: scope.projectId,
      kind: "action_requests",
      AND: [
        { data: { path: ["actionType"], equals: actionType } },
        { data: { path: ["status"], equals: "pending" } },
        { data: { path: ["payload", "idempotencyKey"], equals: key } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  const pending = previous.find(
    (row) => Date.parse(data(row).expiresAt) > Date.now(),
  );
  if (pending) return { requestId: pending.id, taskId: null };
  const request = await createActionRequest(tx, context.actor, {
    actionType,
    requestedBy: { kind: "user", userId: context.actor.userId },
    payload: {
      actorId: context.actor.userId,
      args,
      idempotencyKey: key,
      ceilingMicros: 0,
      approvalContext: context.fingerprint,
    },
  });
  return { requestId: request.id, taskId: null };
}

export const seoContentProposalInput = z
  .strictObject({
    ...targetInput,
    recommendationId: z.uuid(),
    newArticle: z
      .strictObject({
        title: z.string().trim().min(1).max(200),
        locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
        excerpt: z.string().max(500).optional(),
      })
      .optional(),
    updateMetadata: z
      .strictObject({
        version: z.int().min(1),
        seoTitle: z.string().trim().min(1).max(70).optional(),
        metaDescription: z.string().trim().min(1).max(170).optional(),
      })
      .refine((input) => Boolean(input.seoTitle || input.metaDescription))
      .optional(),
  })
  .refine(
    (input) => Boolean(input.newArticle) !== Boolean(input.updateMetadata),
    "Choose one draft action",
  );

async function contentContext(
  tx: DbTx,
  scope: Scope,
  args: z.output<typeof seoContentProposalInput>,
  verifyProvider = false,
) {
  const actor = await currentSeoActor(scope);
  const target = await seoIdentity(
    tx,
    actor,
    args.websiteId,
    args.provider,
    true,
  );
  await requireCmsComposition(tx, actor);
  await permitProperty(tx, actor, target, verifyProvider);
  const recommendation = await tx.seoRecommendation.findFirst({
    where: {
      ...target.identity,
      id: args.recommendationId,
      category: "content",
      status: { in: ["open", "accepted", "in_progress"] },
      ...retainedEvidence(target.settings.keywordRetentionDays),
    },
    select: { id: true, evidence: true },
  });
  if (!recommendation)
    throw new DomainError("SEO_RECOMMENDATION_NOT_FOUND", 404);
  const evidence = z
    .object({
      rule: z.string(),
      siteId: z.uuid(),
      entryId: z.uuid().optional(),
    })
    .safeParse(recommendation.evidence).data;
  const site = await matchingSeoCmsSite(
    tx,
    actor,
    target.site.url,
    target.settings.cmsSiteId,
  );
  if (!site || evidence?.siteId !== site.id)
    throw new DomainError("SEO_CONTENT_NOT_AVAILABLE", 404);
  if (
    args.newArticle &&
    (evidence?.rule !== "new_blog_topic_hypothesis" ||
      !site.locales.includes(args.newArticle.locale))
  )
    throw new DomainError("SEO_CONTENT_PROPOSAL_INVALID", 422);
  let entry;
  if (args.updateMetadata) {
    if (!evidence?.entryId)
      throw new DomainError("SEO_CONTENT_PROPOSAL_INVALID", 422);
    [entry] = await readSeoContentFacts(tx, actor, target.site.url, {
      cmsSiteId: site.id,
      entryId: evidence.entryId,
      limit: 1,
    });
    if (!entry) throw new DomainError("SEO_CONTENT_NOT_AVAILABLE", 404);
  }
  return {
    actor,
    site,
    entry,
    fingerprint: hash({
      binding: target.identity.bindingId,
      site: site.id,
      recommendationId: recommendation.id,
      revision: entry?.publishedRevisionId,
    }),
  };
}

export const seoContentProposeOperation = approvedOperation({
  ...proposalBase,
  name: "seo_content_propose",
  description:
    "Propose a CMS article draft from a saved topic recommendation, or propose SEO metadata changes to a linked CMS draft using its current version. The proposal requires approval in Orbit.",
  mcpScopes: [SEO_READ_SCOPE, "orbit:seo.write", CMS_SCOPE],
  agent: {
    title: { en: "Propose SEO content draft", de: "SEO-Entwurf vorschlagen" },
    summary: {
      en: "Propose a CMS draft linked to an SEO recommendation.",
      de: "Schlägt einen CMS-Entwurf zu einer SEO-Empfehlung vor.",
    },
  },
  input: seoContentProposalInput,
  summary: ({ recommendationId, updateMetadata }) => ({
    recommendationId,
    draftKind: updateMetadata ? "metadata" : "new_article",
  }),
  async approvalContext(tx, scope, args) {
    return (await contentContext(tx, scope, args)).fingerprint;
  },
  async revalidateContext(tx, scope, args, saved) {
    if ((await contentContext(tx, scope, args)).fingerprint !== saved)
      throw new DomainError("SEO_APPROVAL_SOURCE_CHANGED", 409);
  },
  async run(tx, scope, raw) {
    const args = seoContentProposalInput.parse(raw);
    const { actor, site, entry } = await contentContext(tx, scope, args, true);
    if (args.updateMetadata && entry)
      return saveSeoMetadataDraft(
        tx,
        actor,
        entry.entryId,
        args.updateMetadata,
      );
    if (!args.newArticle)
      throw new DomainError("SEO_CONTENT_PROPOSAL_INVALID", 422);
    return submitOriginDraft(tx, actor, {
      origin: {
        module: "seo",
        type: "recommendation",
        id: args.recommendationId,
        version: 1,
      },
      ...args.newArticle,
      body: emptyDoc(),
      siteIds: [site.id],
    });
  },
});

export const seoHandoffOperations = [
  seoTaskProposeOperation,
  seoContentProposeOperation,
];
