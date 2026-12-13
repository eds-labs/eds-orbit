import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { seoCapabilityTier } from "../../../../../packages/module-contracts/src/seo-license.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { AgentPrincipal } from "../../platform/agents/principal.ts";
import { entitlementsFor } from "../../platform/entitlements/entitlements.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { data, DomainError } from "../../shared.ts";
import { pathOf } from "./delivery/live.ts";
import { absoluteUrl } from "./types/routes.ts";

/** Frozen CMS draft target inside an approved editorial work order. */
export const contentBriefSubject = "seo.content_brief";
export const seoHandoffTarget = z.strictObject({
  briefId: z.uuid(),
  version: z.int().positive(),
  websiteId: z.uuid(),
  siteId: z.uuid(),
  siteVersion: z.int().positive(),
  mode: z.enum(["draft", "revision"]),
  entryId: z.uuid().nullable(),
  translationOf: z.uuid().nullable(),
  draftVersion: z.int().positive().nullable(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable(),
});
const handoffInput = seoHandoffTarget.extend({
  document: z.object({
    topic: z.string().min(1).max(200),
    locale: z.string(),
    seoTitle: z.string().min(1).max(70),
    metaDescription: z.string().min(1).max(170),
    primaryKeyword: z.string().max(200),
  }),
});

/** Resolve a CMS article's draft route inside the current project without a provider call. */
export async function seoArticleDraftDestination(
  tx: DbTx,
  scope: Scope,
  input: { siteId: string; locale: string; slug: string },
) {
  const site = await tx.cmsSite.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: input.siteId,
      archivedAt: null,
      locales: { has: input.locale },
    },
    select: { routes: true, trailingSlash: true, baseUrl: true, version: true },
  });
  const path =
    site && pathOf(site, { locale: input.locale, type: "article" }, input.slug);
  return site && path
    ? { url: absoluteUrl(site.baseUrl, path), siteVersion: site.version }
    : null;
}

export async function assertSeoArticleDraftDestination(
  tx: DbTx,
  scope: Scope,
  handoff: z.output<typeof handoffInput>,
  slug: string,
) {
  const [website, destination] = await Promise.all([
    tx.seoWebsite.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        id: handoff.websiteId,
        archivedAt: null,
      },
      select: { url: true },
    }),
    seoArticleDraftDestination(tx, scope, {
      siteId: handoff.siteId,
      locale: handoff.document.locale,
      slug,
    }),
  ]);
  if (
    !website ||
    !destination ||
    destination.siteVersion !== handoff.siteVersion
  )
    throw new DomainError("SEO_CMS_TARGET_MISMATCH", 409);
  const url = new URL(destination.url);
  const allowed = new URL(website.url);
  const root = allowed.pathname.replace(/\/$/, "");
  if (
    url.origin !== allowed.origin ||
    (root && url.pathname !== root && !url.pathname.startsWith(root + "/"))
  )
    throw new DomainError("SEO_CMS_TARGET_MISMATCH", 409);
}

export async function activeSeoContentWorkOrder(
  tx: DbTx,
  scope: Scope,
  principal?: AgentPrincipal,
) {
  if (!principal) return null;
  const row = await tx.agentWorkOrder.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: principal.workOrderId,
    },
    select: {
      subjectType: true,
      subjectId: true,
      startRequestId: true,
      origin: true,
      status: true,
      agentId: true,
      agentVersion: true,
      input: true,
    },
  });
  if (row?.subjectType !== contentBriefSubject) return null;
  const parsed = handoffInput.safeParse(row.input);
  if (
    !row.startRequestId ||
    row.origin !== "manual" ||
    row.status !== "running" ||
    !parsed.success ||
    row.agentId !== principal.agentId ||
    row.agentVersion !== principal.agentVersion ||
    row.subjectId !== parsed.data.briefId
  )
    throw new DomainError("SEO_CMS_HANDOFF_APPROVAL_REQUIRED", 403);
  const approval = data(
    await tx.entity.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        id: row.startRequestId,
        kind: "action_requests",
      },
      select: { data: true },
    }),
  );
  const execution =
    approval.actionType === "seo.content.cms_handoff"
      ? approval.consumedBy?.executionId
      : approval.actionType === "seo.mcp.seo_content_cms_handoff_propose" &&
        approval.executionResult?.workOrderId;
  if (
    approval.status !== "consumed" ||
    approval.decision?.channel !== "web" ||
    execution !== principal.workOrderId
  )
    throw new DomainError("SEO_CMS_HANDOFF_APPROVAL_REQUIRED", 403);
  await assertModuleEnabled(tx, scope, "seo");
  const rights = await entitlementsFor(scope.workspaceId);
  if (seoCapabilityTier(rights.license?.mode, rights.features) === "basic")
    throw new DomainError("SEO_CAPABILITY_ENTITLEMENT_REQUIRED", 403);
  const { briefId, websiteId, version } = parsed.data;
  await tx.$queryRaw`SELECT id FROM "SeoContentBrief"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "websiteId" = ${websiteId}::uuid AND id = ${briefId}::uuid FOR UPDATE`;
  const brief = await tx.seoContentBrief.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: briefId,
      websiteId,
      currentVersion: version,
      planStatus: { not: "archived" },
    },
    select: { id: true },
  });
  if (!brief) throw new DomainError("SEO_BRIEF_VERSION_CHANGED", 409);
  await tx.$queryRaw`SELECT id FROM "CmsSite"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND id = ${parsed.data.siteId}::uuid FOR UPDATE`;
  return parsed.data;
}
