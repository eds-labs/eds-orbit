import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { AgentConfig } from "../../platform/agents/definitions/schema.ts";
import { readAgentDefinition } from "../../platform/agents/definitions/store.ts";
import type { AgentPrincipal } from "../../platform/agents/principal.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, PROJECT_READ } from "../../platform/tenancy/permissions.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../shared.ts";

export const BLOG_SEO_AGENT = "cms.blog_seo";
export const editorialParameters = z
  .strictObject({
    siteId: z.uuid(),
    locales: z
      .array(z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/))
      .min(1)
      .max(3)
      .refine((v) => new Set(v).size === v.length),
    audience: z.string().trim().min(1).max(500),
    topics: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
    voice: z.string().trim().min(1).max(500),
    minWords: z.int().min(300).max(2000),
    maxWords: z.int().min(300).max(2500),
    proposePublication: z.boolean(),
    socialBrief: z.boolean(),
    socialDrafts: z.boolean().optional(),
    imagePolicy: z.enum(["existing", "brief", "request", "none"]),
  })
  .refine((p) => p.minWords <= p.maxWords);
export type EditorialParameters = z.infer<typeof editorialParameters>;

/** Validate the selected site's ownership and languages without trusting model input. */
export async function validateEditorialConfig(
  tx: DbTx,
  scope: Scope,
  config: AgentConfig,
) {
  const p = editorialParameters.parse(config.parameters);
  const required = [
    ...(p.imagePolicy === "request" ? ["marketing_image_propose"] : []),
    ...(p.socialDrafts
      ? ["social_accounts", "social_validate", "social_draft_create"]
      : []),
  ];
  if (required.some((name) => !config.tools.includes(name)))
    throw new DomainError("AGENT_TEMPLATE_RULE", 409);
  const site = await tx.cmsSite.findFirst({
    where: { id: p.siteId, projectId: scope.projectId, archivedAt: null },
  });
  if (!site || p.locales.some((locale) => !site.locales.includes(locale)))
    throw new DomainError("CMS_EDITORIAL_SITE_UNAVAILABLE", 409);
}

export async function activeEditorialParameters(
  tx: DbTx,
  scope: Scope,
  principal?: AgentPrincipal,
) {
  if (!principal) return null;
  const { definition } = await readAgentDefinition(
    tx,
    scope,
    principal.agentId,
  );
  if (definition.active?.templateKey !== BLOG_SEO_AGENT) return null;
  if (
    definition.activation?.version !== principal.agentVersion ||
    definition.status !== "active"
  )
    throw new DomainError("AGENT_NOT_ACTIVE", 409);
  await validateEditorialConfig(tx, scope, definition.active);
  return editorialParameters.parse(definition.active.parameters);
}

/** A configured editorial agent cannot redirect a write to another site or language. */
export async function assertEditorialTarget(
  tx: DbTx,
  scope: Scope,
  principal: AgentPrincipal | undefined,
  target: {
    siteIds?: readonly string[];
    locale?: string;
    entryId?: string;
    publication?: boolean;
  },
) {
  const p = await activeEditorialParameters(tx, scope, principal);
  if (!p) return;
  let { siteIds, locale } = target;
  if (target.entryId) {
    const entry = await tx.cmsEntry.findFirst({
      where: { id: target.entryId, projectId: scope.projectId },
    });
    if (!entry) throw new DomainError("CMS_ENTRY_NOT_FOUND", 404);
    locale = entry.locale;
    siteIds = (
      await tx.cmsEntrySite.findMany({
        where: { entryId: entry.id, projectId: scope.projectId },
      })
    ).map((s) => s.siteId);
  }
  if (
    !locale ||
    !p.locales.includes(locale) ||
    siteIds?.length !== 1 ||
    siteIds[0] !== p.siteId
  )
    throw new DomainError("CMS_EDITORIAL_TARGET_FORBIDDEN", 403);
  if (target.publication && !p.proposePublication)
    throw new DomainError("CMS_EDITORIAL_DRAFT_ONLY", 403);
}

/** Knowledge remains opt-in and module-authorized even through a CMS context tool. */
export async function editorialKnowledgeAllowed(
  tx: DbTx,
  scope: Scope,
  principal?: AgentPrincipal,
) {
  if (!principal?.allow.modules.has("knowledge")) return false;
  await assertModuleEnabled(tx, scope, "knowledge");
  // This CMS tool also reads Knowledge; both people must still have that access.
  for (const userId of new Set(
    [principal.userId, principal.requesterUserId].filter((id): id is string =>
      Boolean(id),
    ),
  )) {
    const actor = await actorScope(scope.workspaceId, scope.projectId, userId);
    if (!actor) throw new DomainError("AGENT_PRINCIPAL_FORBIDDEN", 403);
    authorize(moduleScope(actor, "knowledge"), PROJECT_READ);
  }
  return true;
}
