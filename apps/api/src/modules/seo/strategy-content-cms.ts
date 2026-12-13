import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  BLOG_SEO_AGENT,
  cmsAvailable,
  contentBriefSubject,
  editorialParameters,
  validateEditorialConfig,
  requireCmsComposition,
  seoArticleDraftDestination,
  seoDraftTranslationGroup,
  saveSeoMetadataDraft,
  seoPublishedContent,
} from "../cms/contract.ts";
import { listAgents } from "../../platform/agents/definitions/service.ts";
import {
  agentPlatformEnabled,
  assertManualWorkOrder,
  insertWorkOrder,
  workOrderView,
} from "../../platform/agents/work-orders/service.ts";
import { requireSpendMandate } from "../../platform/ai/spend-mandate.ts";
import {
  consumeActionRequest,
  createActionRequest,
  type ActionDefinition,
} from "../../platform/governance/action-requests.ts";
import {
  AGENTS_READ,
  authorize,
  can,
  PROJECT_OWN,
} from "../../platform/tenancy/permissions.ts";
import { audit, data, DomainError, hash } from "../../shared.ts";
import { matchingSeoCmsSite } from "./content-mapping.ts";
import { requireSeoAccess } from "./gate.ts";
import { currentSeoActor, seoSite, seoTenant } from "./intelligence-store.ts";
import { seoSettings } from "./intelligence-contract.ts";
import { keywordKey } from "./keyword-store.ts";
import { SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import { contentWorkOrderInput } from "./strategy-content-agent-contract.ts";
import {
  cmsHandoffInput,
  type CmsHandoffInput,
} from "./strategy-content-contract.ts";
import { getCurrentBriefRevision } from "./strategy-content-store.ts";

export const cmsBriefHandoffType = "seo.content.cms_handoff";
const siteKey = (scope: Scope) => seoTenant(scope);
const targetSite = (
  tx: DbTx,
  scope: Scope,
  site: Awaited<ReturnType<typeof seoSite>>,
) =>
  matchingSeoCmsSite(
    tx,
    scope,
    site.url,
    seoSettings.parse(site.intelligence?.settings ?? {}).cmsSiteId,
  );

export async function listContentCmsTargets(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  const site = await seoSite(tx, scope, websiteId);
  if (!(await cmsAvailable(tx, scope)))
    return { available: false, sites: [], agents: [] };
  const cms = await targetSite(tx, scope, site);
  if (!cms) return { available: true, sites: [], agents: [] };
  // Draft titles are visible only to CMS readers; the site helper enforces that permission.
  const refs = siteKey(scope);
  const [detail, refsForSite, live, visible] = await Promise.all([
    tx.cmsSite.findFirstOrThrow({
      where: { ...refs, id: cms.id },
      select: { id: true, name: true, baseUrl: true, locales: true },
    }),
    tx.cmsEntrySite.findMany({
      where: { ...refs, siteId: cms.id },
      select: { entryId: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    seoPublishedContent(tx, scope, cms.id, { limit: 100 }),
    agentPlatformEnabled() && can(scope, AGENTS_READ)
      ? listAgents(tx, scope)
      : [],
  ]);
  const ids = refsForSite.map(({ entryId }) => entryId);
  const [entries, drafts] = ids.length
    ? await Promise.all([
        tx.cmsEntry.findMany({
          where: {
            ...refs,
            id: { in: ids },
            archivedAt: null,
            type: "article",
          },
          select: { id: true, locale: true },
        }),
        tx.cmsDraft.findMany({
          where: { ...refs, entryId: { in: ids } },
          select: { entryId: true, title: true },
        }),
      ])
    : [[], []];
  const agents = visible.flatMap((agent) => {
    if (
      agent.status !== "active" ||
      agent.active?.templateKey !== BLOG_SEO_AGENT ||
      !agent.active.triggers.some(({ kind }) => kind === "manual")
    )
      return [];
    const result = editorialParameters.safeParse(agent.active.parameters);
    if (!result.success || result.data.siteId !== cms.id) return [];
    return [
      {
        id: agent.id,
        name: agent.name,
        siteId: cms.id,
        locales: result.data.locales,
      },
    ];
  });
  const titles = new Map(drafts.map(({ entryId, title }) => [entryId, title]));
  const urls = new Map(live.map(({ entryId, url }) => [entryId, url]));
  return {
    available: true,
    agents,
    sites: [
      {
        ...detail,
        agentIds: agents.map(({ id }) => id),
        entries: entries.map((entry) => ({
          ...entry,
          title: titles.get(entry.id) ?? "",
          liveUrl: urls.get(entry.id) ?? null,
        })),
      },
    ],
  };
}

export const cmsHandoffApproval = z.strictObject({
  briefId: z.uuid(),
  websiteId: z.uuid(),
  input: cmsHandoffInput,
  locale: z.string(),
  topic: z.string(),
  documentHash: z.string(),
  inputsHash: z.string(),
  draftVersion: z.int().positive().nullable(),
  siteVersion: z.int().positive(),
  destinationUrl: z.string(),
  activationVersion: z.int().positive().nullable(),
  ceilingMicros: z.int().nonnegative(),
  seoTitle: z.string(),
  metaDescription: z.string(),
});
type Payload = z.infer<typeof cmsHandoffApproval>;

const toolsFor = (mode: CmsHandoffInput["mode"]) => [
  "cms_editorial_context",
  "cms_entries",
  "cms_entry_get",
  "cms_publication_status",
  "cms_media",
  mode === "draft" ? "cms_draft_create" : "cms_draft_update",
];

async function checkExistingEntry(
  tx: DbTx,
  scope: Scope,
  entryId: string,
  siteId: string,
  locale: string,
) {
  const refs = siteKey(scope);
  const [entry, sites, draft] = await Promise.all([
    tx.cmsEntry.findFirst({
      where: {
        ...refs,
        id: entryId,
        archivedAt: null,
        locale,
        type: "article",
      },
      select: { id: true, slug: true },
    }),
    tx.cmsEntrySite.findMany({
      where: { ...refs, entryId },
      select: { siteId: true },
      take: 2,
    }),
    tx.cmsDraft.findFirst({
      where: { ...refs, entryId },
      select: { version: true },
    }),
  ]);
  if (!entry || !draft || sites.length !== 1 || sites[0]?.siteId !== siteId)
    throw new DomainError("SEO_CMS_TARGET_MISMATCH", 404);
  return { ...draft, slug: entry.slug };
}

async function checkDuplicate(
  tx: DbTx,
  scope: Scope,
  siteId: string,
  locale: string,
  briefId: string,
  terms: string[],
) {
  const refs = siteKey(scope);
  const linked = await tx.cmsEntry.findFirst({
    where: {
      ...refs,
      archivedAt: null,
      AND: [
        { originRef: { path: ["module"], equals: "seo" } },
        { originRef: { path: ["type"], equals: "content_brief" } },
        { originRef: { path: ["id"], equals: briefId } },
      ],
    },
    select: { id: true },
  });
  if (linked) throw new DomainError("SEO_CMS_DUPLICATE", 409);
  const drafts = await tx.cmsDraft.findMany({
    where: {
      ...refs,
      OR: terms.map((title) => ({
        title: { equals: title, mode: "insensitive" },
      })),
    },
    select: { entryId: true },
    take: 150,
  });
  const entries = drafts.length
    ? await tx.cmsEntry.findMany({
        where: {
          ...refs,
          id: { in: drafts.map(({ entryId }) => entryId) },
          locale,
          archivedAt: null,
        },
        select: { id: true },
      })
    : [];
  if (
    entries.length &&
    (await tx.cmsEntrySite.findFirst({
      where: { ...refs, siteId, entryId: { in: entries.map(({ id }) => id) } },
      select: { entryId: true },
    }))
  )
    throw new DomainError("SEO_CMS_DUPLICATE", 409);
}

export async function inspectContentCmsHandoff(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  input: CmsHandoffInput,
) {
  await requireCmsComposition(tx, scope);
  const { brief, site } = await getCurrentBriefRevision(
    tx,
    scope,
    websiteId,
    briefId,
    input.version,
  );
  const cms = await targetSite(tx, scope, site);
  const { document } = brief;
  if (!cms || cms.id !== input.siteId || !cms.locales.includes(document.locale))
    throw new DomainError("SEO_CMS_TARGET_MISMATCH", 404);
  if (input.scheduledAt && Date.parse(input.scheduledAt) <= Date.now())
    throw new DomainError("SEO_CMS_SCHEDULE_IN_PAST", 422);
  if (input.mode === "draft" && document.kind === "refresh")
    throw new DomainError("SEO_CMS_EXISTING_ENTRY_REQUIRED", 422);
  const draft = input.entryId
    ? await checkExistingEntry(
        tx,
        scope,
        input.entryId,
        input.siteId,
        document.locale,
      )
    : null;
  await tx.$queryRaw`SELECT id FROM "CmsSite"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND id = ${cms.id}::uuid FOR UPDATE`;
  const destination = await seoArticleDraftDestination(tx, scope, {
    siteId: cms.id,
    locale: document.locale,
    slug: draft?.slug ?? "seo-brief",
  });
  if (!destination || !seoPageUrl(destination.url, site.url))
    throw new DomainError("SEO_CMS_TARGET_MISMATCH", 404);
  if (input.entryId && document.targetUrl) {
    const [live] = await seoPublishedContent(tx, scope, cms.id, {
      entryId: input.entryId,
      limit: 1,
    });
    if (!live || seoPageUrl(live.url, site.url) !== document.targetUrl)
      throw new DomainError("SEO_CMS_TARGET_MISMATCH", 404);
  }
  if (input.translationOf)
    await seoDraftTranslationGroup(tx, scope, {
      translationOf: input.translationOf,
      siteId: cms.id,
      type: "article",
      locale: document.locale,
    });
  if (!input.entryId)
    await checkDuplicate(tx, scope, cms.id, document.locale, briefId, [
      document.topic,
      document.seoTitle,
      document.primaryKeyword,
    ]);
  let activationVersion = null;
  let ceilingMicros = 0;
  if (input.mode !== "metadata") {
    if (!input.agentId || !agentPlatformEnabled())
      throw new DomainError("SEO_CMS_AGENT_UNAVAILABLE", 409);
    const {
      definition: { active, activation },
    } = await assertManualWorkOrder(tx, scope, input.agentId);
    if (
      active.templateKey !== BLOG_SEO_AGENT ||
      !active.tools.includes("cms_editorial_context") ||
      !active.tools.includes(
        input.mode === "draft" ? "cms_draft_create" : "cms_draft_update",
      )
    )
      throw new DomainError("SEO_CMS_AGENT_UNAVAILABLE", 409);
    await validateEditorialConfig(tx, scope, active);
    const parameters = editorialParameters.parse(active.parameters);
    if (
      parameters.siteId !== cms.id ||
      !parameters.locales.includes(document.locale)
    )
      throw new DomainError("SEO_CMS_TARGET_MISMATCH", 404);
    const sponsor = await currentSeoActor({
      ...scope,
      userId: activation.sponsorUserId,
    });
    await requireCmsComposition(tx, sponsor);
    await requireSpendMandate(tx, scope);
    activationVersion = activation.version;
    ceilingMicros = active.budget.runCeilingMicros;
  } else if (input.agentId)
    throw new DomainError("SEO_CMS_METADATA_AGENT_UNNEEDED", 422);
  const inputsHash = hash(input);
  const payload: Payload = {
    briefId,
    websiteId,
    input,
    topic: document.topic,
    locale: document.locale,
    documentHash: hash(document),
    inputsHash,
    draftVersion: draft?.version ?? null,
    siteVersion: destination.siteVersion,
    destinationUrl: destination.url,
    activationVersion,
    ceilingMicros,
    seoTitle: document.seoTitle,
    metaDescription: document.metaDescription,
  };
  return { payload, document };
}

export async function assertExactContentCmsHandoff(
  tx: DbTx,
  scope: Scope,
  proposed: Payload,
) {
  const actor = await currentSeoActor(scope);
  authorize(actor, PROJECT_OWN, "OWNER_REQUIRED");
  const target = await inspectContentCmsHandoff(
    tx,
    actor,
    proposed.websiteId,
    proposed.briefId,
    proposed.input,
  );
  if (hash(proposed) !== hash(target.payload))
    throw new DomainError("PROPOSED_CHANGE_OUTDATED", 409);
  return { actor, document: target.document };
}

export async function executeApprovedContentCmsHandoff(
  tx: DbTx,
  scope: Scope,
  proposed: Payload,
  requestId: string,
) {
  const { actor, document } = await assertExactContentCmsHandoff(
    tx,
    scope,
    proposed,
  );
  const { input, briefId, websiteId } = proposed;
  if (input.mode === "metadata") {
    const target = await saveSeoMetadataDraft(tx, actor, input.entryId!, {
      version: proposed.draftVersion!,
      seoTitle: document.seoTitle,
      metaDescription: document.metaDescription,
    });
    await audit(tx, actor, "seo.content_brief.cms_metadata_drafted", briefId, {
      websiteId,
      ...target,
      requestId: requestId,
      version: input.version,
    });
    return {
      executionId: target.entryId,
      entryId: target.entryId,
      status: "draft_saved" as const,
    };
  }
  const order = await insertWorkOrder(tx, actor, {
    agentId: input.agentId!,
    origin: "manual",
    originRef: requestId,
    startRequestId: requestId,
    idempotencyKey: `seo:cms-brief:${requestId}`,
    requestedBy: { kind: "user", userId: actor.userId },
    requesterUserId: actor.userId,
    subject: { type: contentBriefSubject, id: briefId },
    goal: "Prepare the single authorized SEO brief in input. Follow the SEO handoff constraints in the CMS template. Report the resulting entry ID.",
    restrictTools: toolsFor(input.mode),
    input: contentWorkOrderInput.parse({
      briefId,
      websiteId,
      version: input.version,
      siteId: input.siteId,
      siteVersion: proposed.siteVersion,
      mode: input.mode,
      entryId: input.entryId ?? null,
      translationOf: input.translationOf ?? null,
      draftVersion: proposed.draftVersion,
      scheduledAt: input.scheduledAt ?? null,
      document,
    }),
  });
  if (
    order.workOrder.startRequestId !== requestId ||
    order.workOrder.agentVersion !== proposed.activationVersion
  )
    throw new DomainError("SEO_CMS_HANDOFF_ALREADY_OPEN", 409);
  await audit(tx, actor, "seo.content_brief.cms_handoff_queued", briefId, {
    websiteId,
    workOrderId: order.workOrder.id,
    requestId: requestId,
    version: input.version,
  });
  return {
    executionId: order.workOrder.id,
    workOrderId: order.workOrder.id,
    agentId: order.workOrder.agentId,
    status: order.workOrder.status,
  };
}

const action: ActionDefinition<Payload> = {
  riskClass: "G",
  approvalMode: "approval_required",
  deciderRole: "owner",
  policyRequired: false,
  ttlMs: 24 * 60 * 60 * 1000,
  payload: cmsHandoffApproval,
  costCeilingMicros: ({ ceilingMicros }) => ceilingMicros,
  summary: ({
    input,
    briefId,
    websiteId,
    topic,
    locale,
    draftVersion,
    siteVersion,
    destinationUrl,
    activationVersion,
    seoTitle,
    metaDescription,
  }) => ({
    briefId,
    websiteId,
    topic,
    locale,
    target: input,
    draftVersion,
    siteVersion,
    ...(input.entryId ? { destinationUrl } : {}),
    activationVersion,
    seoTitle,
    metaDescription,
  }),
  async revalidate(tx, scope, proposed) {
    await assertExactContentCmsHandoff(tx, scope, proposed);
  },
  async onApproved(tx, scope, row) {
    const decision = data(row);
    if (decision.decision?.channel !== "web")
      throw new DomainError("DECISION_USER_REQUIRED", 403);
    const proposed = cmsHandoffApproval.parse(decision.payload);
    const result = await executeApprovedContentCmsHandoff(
      tx,
      scope,
      proposed,
      row.id,
    );
    await consumeActionRequest(
      tx,
      scope,
      row.id,
      result.executionId,
      decision.packageHash,
    );
  },
  async executionResult(tx, scope, row) {
    const stored = data(row);
    const proposed = cmsHandoffApproval.parse(stored.payload);
    const consumed = stored.consumedBy?.executionId;
    if (typeof consumed !== "string") return null;
    if (proposed.input.mode === "metadata")
      return { entryId: consumed, status: "draft_saved" };
    const work = await tx.agentWorkOrder.findFirst({
      where: { ...siteKey(scope), id: consumed, startRequestId: row.id },
    });
    if (!work) return null;
    const view = workOrderView(work);
    return { workOrderId: view.id, status: view.status, agentId: view.agentId };
  },
};

export const strategyContentActionTypes = { [cmsBriefHandoffType]: action };

export async function proposeContentCmsHandoff(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  input: CmsHandoffInput,
) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  const { payload } = await inspectContentCmsHandoff(
    tx,
    scope,
    websiteId,
    briefId,
    input,
  );
  const packageHash = hash({ actionType: cmsBriefHandoffType, payload });
  const key = `seo:cms-handoff:${scope.workspaceId}:${scope.projectId}:${packageHash}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const previous = await tx.entity.findFirst({
    where: {
      ...siteKey(scope),
      kind: "action_requests",
      AND: [
        { data: { path: ["actionType"], equals: cmsBriefHandoffType } },
        { data: { path: ["packageHash"], equals: packageHash } },
        { data: { path: ["status"], equals: "pending" } },
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  const row =
    previous && Date.parse(data(previous).expiresAt) > Date.now()
      ? previous
      : await createActionRequest(tx, scope, {
          actionType: cmsBriefHandoffType,
          payload,
          requestedBy: { kind: "user", userId: scope.userId },
        });
  return {
    requestId: row.id,
    status: "pending" as const,
    approvalUrl: `/p/${scope.projectId}/decisions`,
  };
}
