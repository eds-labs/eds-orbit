import { z } from "zod";
import { linkAllowed, wordCount, isOrbitDoc, type TextRun } from "../../../../../packages/content-doc/src/index.ts";
import { agentExecutionRequester, currentAgentExecution } from "../../platform/agents/agent-execution.ts";
import { assertEditorialTarget } from "./editorial.ts";
import { cmsEditorialContextTool, publicFactEvidence, saveEditorialEvidence } from "./editorial-context.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { defineTool, type ToolContext } from "../../platform/agents/tools/registry.ts";
import { jsonBytes, recordsWithinBytes, toolTextPage } from "../../platform/agents/tools/result-page.ts";
import { CMS_SCOPE } from "../../platform/mcp/scopes.ts";
import { mcpApproveUrl, mcpProposalOrigin, mcpRequester } from "../../platform/mcp/proposals.ts";
import { assertModuleEnabledFor } from "../../platform/modules/enforcement.ts";
import { modelParameters, readOperation, serviceArgs } from "../../platform/tasks/operation-tools.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { currentActionRequestStatus, type RequestedBy } from "../action-requests.ts";
import { data, DomainError, hash } from "../../shared.ts";
import { entryStatus, submitOriginDraft } from "./contract.ts";
import { activeSeoContentWorkOrder, assertSeoArticleDraftDestination } from "./seo-brief-handoff.ts";
import { encodeCursor, lockEntry } from "./entries/common.ts";
import { getEntry, insertEntry, listEntries, saveDraft, sitesOf } from "./entries/entries.ts";
import { contentHashOf, snapshotOf } from "./entries/revisions.ts";
import { requireCms } from "./gate.ts";
import { importAsset, listAssets } from "./media/assets.ts";
import { CMS_COMPOSE, CMS_PUBLISH_REQUEST, CMS_READ } from "./permissions.ts";
import { requestPublication } from "./publishing/approval.ts";
import { preflight } from "./publishing/preflight.ts";
import { pendingRequestFor, PUBLISH_ACTION } from "./publishing/requests.ts";
import { listSites } from "./sites/sites.ts";
import { seoSchema } from "./types/seo.ts";

// The content module's assistant and MCP tools (ADR 0029 §6, CH1.16). Every
// tool needs the module on, the member's permission and, over MCP, the
// content scope `orbit:cms`. Reads (R0) list sites, entries, media and
// publication status. Draft writes and media imports are internal (W0, MCP
// with `orbit:write`): nothing becomes public. A publication is only ever
// proposed (P_proposal): it becomes the content module's own approval
// request (`cms.entry.publish`), which the owner or a content editor decides
// in Orbit (decision E-4); no mandate covers it.

const shared = { module: "cms", feature: "cms" as const, mcpScopes: [CMS_SCOPE] };
// A UUID with a short pattern keeps tool schemas small for the model.
const id = z.string().regex(/^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/);
const locale = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);

async function guard(scope: Scope, permission: PermissionDef) {
  authorize(scope, permission);
  await assertModuleEnabledFor(scope, "cms");
  await scoped(scope.workspaceId, scope.projectId, (tx) => requireCms(tx, scope));
}

/**
 * Plain text to orbit-doc: blank lines separate paragraphs, `## ` and `### `
 * start headings, lines starting with `- ` form a list. For clients that do
 * not build orbit-doc JSON themselves.
 */
export function textInlines(text: string): TextRun[] {
  const out: TextRun[] = [];
  const pattern = /\[([^\]\n]+)\]\(([^\s)]+)\)/g;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index! > start) out.push({ text: text.slice(start, match.index) });
    out.push(linkAllowed(match[2]!) ? { text: match[1]!, link: { href: match[2]! } } : { text: match[1]! });
    start = match.index! + match[0].length;
  }
  if (start < text.length) out.push({ text: text.slice(start) });
  return out.length ? out : [{ text }];
}

export function textToDoc(text: string) {
  const blocks: object[] = [];
  for (const chunk of text.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const part = chunk.trim();
    if (!part) continue;
    const heading = /^(#{2,4})\s+(.+)$/.exec(part);
    if (heading && !part.includes("\n")) {
      blocks.push({ type: "heading", level: heading[1]!.length, content: textInlines(heading[2]!.trim()) });
      continue;
    }
    const lines = part.split("\n");
    if (lines.every((line) => /^[-*]\s+/.test(line.trim())))
      blocks.push({
        type: "list",
        ordered: false,
        items: lines.map((line) => [{ type: "paragraph", content: textInlines(line.trim().replace(/^[-*]\s+/, "")) }]),
      });
    else blocks.push({ type: "paragraph", content: textInlines(lines.map((l) => l.trim()).join(" ")) });
  }
  return { schema: "orbit-doc", version: 1, blocks };
}

const bodyOf = (args: { body?: unknown; text?: string }) => {
  if (args.body !== undefined && args.text !== undefined) throw new DomainError("CMS_BODY_AMBIGUOUS", 422);
  return args.text !== undefined ? textToDoc(args.text) : args.body;
};

// ----------------------------------------------------------------- reads

export const cmsSitesTool = readOperation({
  ...shared,
  name: "cms_sites",
  agent: { title: { en: "Websites", de: "Websites" }, summary: { en: "Lists project websites and languages.", de: "Listet Projektwebsites und Sprachen." } },
  description: "The project's websites for content: id, name, address, languages, routes and verification state.",
  input: z.object({}).strict(),
  permission: CMS_READ,
  async run(tx, scope) {
    const { items } = await listSites(tx, scope, {});
    return {
      items: items.map((s) => ({
        siteId: s.id,
        name: s.name,
        baseUrl: s.baseUrl,
        locales: s.locales,
        defaultLocale: s.defaultLocale,
        routes: s.routes,
        verification: s.verification,
        contentRules: s.contentRules,
      })),
    };
  },
});

export const cmsEntriesTool = readOperation({
  ...shared,
  name: "cms_entries",
  agent: { title: { en: "Articles", de: "Artikel" }, summary: { en: "Finds existing drafts and articles.", de: "Findet vorhandene Entwürfe und Artikel." } },
  description:
    "Content entries (articles) with status (draft, scheduled, published, archived), language, title and whether a publication request is open. Filter by type, locale, status (comma-separated), siteId or q (title); cursor pages.",
  input: z
    .object({
      type: z.string().max(31).optional(),
      locale: locale.optional(),
      status: z.string().max(80).optional(),
      siteId: id.optional(),
      q: z.string().trim().min(1).max(100).optional(),
      cursor: z.string().max(200).optional(),
      limit: z.int().min(1).max(50).optional(),
    })
    .strict(),
  permission: CMS_READ,
  async run(tx, scope, args) {
    if (!currentAgentExecution()) return listEntries(tx, scope, args);
    const page = await listEntries(tx, scope, { ...args, limit: Math.min(args.limit ?? 8, 12) });
    const records = page.items.map(({ id, type, locale, translationGroupId, slug, status, publishedRevisionId, version, title, excerpt, pendingRequest }) => ({
      id, type, locale, translationGroupId, slug, status, publishedRevisionId, version, title, excerpt, pendingRequest,
    }));
    const items = recordsWithinBytes(records, 7600);
    const last = page.items[items.length - 1];
    return {
      items,
      nextCursor: last && items.length < records.length
        ? encodeCursor({ id: last.id, updatedAt: new Date(last.updatedAt) })
        : page.nextCursor,
    };
  },
});

export const cmsEntryGetTool = readOperation({
  ...shared,
  name: "cms_entry_get",
  agent: { title: { en: "Article and checks", de: "Artikel und Prüfung" }, summary: { en: "Reads the draft, version and publication checks.", de: "Liest Entwurf, Version und Veröffentlichungsprüfung." } },
  description:
    "One entry: its draft (title, excerpt, body as orbit-doc, SEO, fields, images, terms, authors, version), the live revision, the sites, live URLs, an open request and what would stop its publication (preflight issues). Configured agents omit the body by default. Set includeBody true to read it; follow nextBodyOffset with the same draftVersion for a large body. Set includeBody false for a compact post-save check with word count.",
  input: z.object({
    entryId: id,
    includeBody: z.boolean().optional(),
    bodyOffset: z.int().min(0).optional(),
    draftVersion: z.int().min(1).optional(),
  }).strict(),
  permission: CMS_READ,
  async run(tx, scope, args) {
    const entry = await getEntry(tx, scope, args.entryId);
    const [status] = await entryStatus(tx, scope, [args.entryId]);
    const row = await tx.cmsEntry.findFirstOrThrow({ where: { id: args.entryId, projectId: scope.projectId } });
    const draft = await tx.cmsDraft.findFirstOrThrow({ where: { entryId: row.id, projectId: scope.projectId } });
    const issues = await preflight(tx, scope, row, { ...draft, slug: row.slug }, await sitesOf(tx, scope, row.id));
    const checks = { preflight: { ok: issues.length === 0, issues }, wordCount: isOrbitDoc(draft.body) ? wordCount(draft.body) : null, urls: status?.urls ?? [] };
    const agent = Boolean(currentAgentExecution());
    if (!agent && args.includeBody !== false) return { ...checks, ...entry };
    const { body, ...draftSummary } = entry.draft;
    const compact = { ...checks, ...entry, draft: draftSummary, bodyOmitted: true };
    if (args.includeBody !== true) return compact;
    if ((args.bodyOffset !== undefined && args.draftVersion === undefined) ||
      (args.draftVersion !== undefined && args.draftVersion !== draft.version))
      throw new DomainError("CMS_DRAFT_VERSION_CONFLICT", 409);
    if (args.bodyOffset === undefined && jsonBytes(body) <= 4600)
      return { ...checks, ...entry };
    const page = toolTextPage(JSON.stringify(body), args.bodyOffset ?? 0, 4600);
    return { ...compact, bodyJson: page.text, nextBodyOffset: page.nextOffset };
  },
});

export const cmsPublicationStatusTool = readOperation({
  ...shared,
  name: "cms_publication_status",
  agent: { title: { en: "Publication status", de: "Veröffentlichungsstatus" }, summary: { en: "Reads live URLs and pending approvals.", de: "Liest Live-URLs und offene Freigaben." } },
  description: "Status of up to 20 entries: live state, live revision, scheduled time, open request and live URLs per site.",
  input: z.object({ entryIds: z.array(id).min(1).max(20) }).strict(),
  permission: CMS_READ,
  async run(tx, scope, args) {
    const items = await entryStatus(tx, scope, args.entryIds);
    return { items, missing: args.entryIds.filter((e: string) => !items.some((i) => i.entryId === e)) };
  },
});

export const cmsMediaListTool = readOperation({
  ...shared,
  name: "cms_media",
  agent: { title: { en: "Article images", de: "Artikelbilder" }, summary: { en: "Lists images and localized alternative text.", de: "Listet Bilder und sprachabhängige Alternativtexte." } },
  description: "Images of the content media library with asset IDs, size and AI label state. Configured agents get the available alt text languages; pass locale to read one localized alt text. q searches names; follow nextCursor with the same q.",
  input: z.object({
    q: z.string().trim().min(1).max(100).optional(),
    cursor: z.string().max(200).optional(),
    locale: locale.optional(),
  }).strict(),
  permission: CMS_READ,
  async run(tx, scope, args) {
    const { locale: language, ...query } = args;
    if (!currentAgentExecution()) return listAssets(tx, scope, query);
    const page = await listAssets(tx, scope, { ...query, limit: 3 });
    return {
      items: page.items.map(({ id, name, mime, width, height, bytes, alt, aiLabel, version }) => ({
        id, name, mime, width, height, bytes, aiLabel, version,
        altLocales: Object.keys(alt).sort(),
        ...(language ? { alt: alt[language] ?? null } : {}),
      })),
      nextCursor: page.nextCursor,
    };
  },
});

// ---------------------------------------------------------- draft writes

const writeShape = { entryId: z.string(), draftVersion: z.number(), deduplicated: z.boolean() };
const draftOutput = z.object(writeShape).strict();
const draftContent = {
  title: z.string().trim().min(1).max(200).optional(),
  excerpt: z.string().max(500).optional(),
  /** orbit-doc-v1 JSON; or `text` below. */
  body: z.unknown().optional(),
  /** Plain text with blank lines, `## ` headings and `- ` lists, converted to orbit-doc. */
  text: z.string().max(100_000).optional(),
  seo: z.unknown().optional(),
  fields: z.unknown().optional(),
  heroAssetId: id.nullable().optional(),
  termIds: z.array(id).max(50).optional(),
  authorIds: z.array(id).max(10).optional(),
};

const createInput = z
  .object({
    type: z.string().max(31).optional(),
    locale,
    siteIds: z.array(id).max(20).optional(),
    ...draftContent,
    translationOf: id.optional(),
    factIds: z.array(id).max(20).optional(),
    title: z.string().trim().min(1).max(200),
    idempotencyKey: z.string().min(8).max(128),
  })
  .strict();

// Models write plain text and typed SEO. MCP clients retain orbit-doc and
// custom fields; the strict model API rejects those open-ended JSON schemas.
const draftSeoInput = z.object({ seo: seoSchema.optional() }).strict();
const draftResponsesParameters = (input: z.ZodObject) =>
  modelParameters(
    input.omit({ body: true, fields: true }).extend(draftSeoInput.shape),
  );

function normalizeAgentDraftSeo(raw: unknown) {
  if (raw && typeof raw === "object" && "seo" in raw && raw.seo != null) {
    return { ...raw, ...serviceArgs(draftSeoInput, { seo: raw.seo }) };
  }
  return raw;
}

const clientOf = (ctx: ToolContext) => ctx.principal ? `agent:${ctx.principal.agentId}:${ctx.principal.workOrderId}` : (ctx.channel?.kind === "mcp" ? ctx.channel.clientId : "assistant");

export const cmsDraftCreateTool = defineTool({
  name: "cms_draft_create",
  catalog: { title: { en: "Create article draft", de: "Artikelentwurf anlegen" }, summary: { en: "Stores a complete draft or linked translation.", de: "Speichert einen vollständigen Entwurf oder eine verknüpfte Übersetzung." } },
  namespace: "cms",
  description:
    "Create a content entry (article) as a draft in one language, optionally assigned to sites. Give the body as orbit-doc JSON (body) or plain text (text). Nothing is published; use cms_publish_propose. Use translationOf to link another language of an existing article. Configured agents pass the public factIds used for product claims. Retry with the same idempotencyKey returns the same entry.",
  parameters: modelParameters(createInput),
  responsesParameters: draftResponsesParameters(createInput),
  risk: "W0_internal",
  agentMinMode: "draft",
  permission: CMS_COMPOSE,
  feature: shared.feature,
  mcpScopes: shared.mcpScopes,
  mcpProjectRequired: true,
  deferLoading: true,
  exposure: { assistant: false, mcp: true, agent: true },
  outputSchema: draftOutput,
  agentTestPreview(raw) {
    const input = createInput.parse(serviceArgs(createInput, normalizeAgentDraftSeo(raw)));
    return { title: input.title, locale: input.locale, excerpt: input.excerpt, text: input.text };
  },
  async execute(ctx, raw) {
    const args = serviceArgs(
      createInput,
      ctx.principal ? normalizeAgentDraftSeo(raw) : raw,
    ) as z.infer<typeof createInput>;
    await guard(ctx.scope, CMS_COMPOSE);
    const { idempotencyKey, translationOf, factIds, ...rest } = args;
    const argsHash = hash({ ...rest, ...(translationOf ? { translationOf } : {}), ...(factIds ? { factIds } : {}) });
    const result = await userScoped(ctx.scope, async (tx) => {
      // Concurrent retries with one key wait for each other, so only one creates.
      await assertEditorialTarget(tx, ctx.scope, ctx.principal, rest);
      const handoff = await activeSeoContentWorkOrder(tx, ctx.scope, ctx.principal);
      if (handoff) {
        if (handoff.mode !== "draft" || rest.locale !== handoff.document.locale ||
          rest.siteIds?.length !== 1 || rest.siteIds[0] !== handoff.siteId ||
          (rest.type && rest.type !== "article") || (translationOf !== undefined && translationOf !== handoff.translationOf) || rest.fields !== undefined)
          throw new DomainError("SEO_CMS_HANDOFF_TARGET_FORBIDDEN", 403);
        const key = `seo:cms-brief-draft:${ctx.scope.workspaceId}:${ctx.scope.projectId}:${handoff.briefId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        const evidence = await publicFactEvidence(tx, ctx, factIds ?? []);
        const title = handoff.document.topic;
        const draftDoc = bodyOf(rest);
        if (!isOrbitDoc(draftDoc) || wordCount(draftDoc) < 1)
          throw new DomainError("SEO_CMS_HANDOFF_BODY_REQUIRED", 422);
        const saved = await submitOriginDraft(tx, ctx.scope, {
          origin: { module: "seo", type: "content_brief", id: handoff.briefId, version: handoff.version },
          type: "article", locale: rest.locale, siteIds: rest.siteIds, title,
          translationOf: handoff.translationOf ?? undefined,
          excerpt: rest.excerpt, body: draftDoc,
          seo: {
            seoTitle: handoff.document.seoTitle,
            metaDescription: handoff.document.metaDescription,
            ...(handoff.document.primaryKeyword.length <= 80 ? { focusKeyword: handoff.document.primaryKeyword } : {}),
          },
          heroAssetId: rest.heroAssetId, termIds: rest.termIds, authorIds: rest.authorIds,
        });
        const target = await tx.cmsEntry.findFirstOrThrow({ where: { id: saved.entryId, workspaceId: ctx.scope.workspaceId, projectId: ctx.scope.projectId, archivedAt: null }, select: { slug: true } });
        await assertSeoArticleDraftDestination(tx, ctx.scope, handoff, target.slug);
        if (evidence && !saved.deduplicated) await saveEditorialEvidence(tx, ctx.scope, saved.entryId, evidence);
        return { entryId: saved.entryId, draftVersion: saved.draftVersion, deduplicated: saved.deduplicated };
      }
      const principal = ctx.principal;
      const evidence = principal ? await publicFactEvidence(tx, ctx, factIds ?? []) : undefined;
      const retryRoot = principal?.retryRootWorkOrderId ?? principal?.retryOfWorkOrderId;
      if (principal) {
        const lineage = retryRoot ?? principal.workOrderId;
        const key = ["cms-draft-lineage", ctx.scope.workspaceId, ctx.scope.projectId, principal.agentId, lineage].join(":");
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      }
      const lockKey = `orbit:cms_draft_create:${ctx.scope.projectId}:${ctx.scope.userId}:${clientOf(ctx)}:${idempotencyKey}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      // A retry finds the entry it made: same member, client and key.
      const earlier = await tx.cmsEntry.findFirst({
        where: {
          projectId: ctx.scope.projectId,
          createdBy: ctx.scope.userId,
          AND: [
            { originRef: { path: ["tool"], equals: "cms_draft_create" } },
            { originRef: { path: ["clientId"], equals: clientOf(ctx) } },
            { originRef: { path: ["idempotencyKey"], equals: idempotencyKey } },
          ],
        },
      });
      if (earlier) {
        if ((earlier.originRef as { argsHash?: string } | null)?.argsHash !== argsHash) throw new DomainError("IDEMPOTENCY_KEY_REUSED", 409);
        const draft = await tx.cmsDraft.findFirstOrThrow({ where: { entryId: earlier.id, projectId: ctx.scope.projectId } });
        return { entryId: earlier.id, draftVersion: draft.version, deduplicated: true };
      }
      if (principal) {
        const candidates = await tx.cmsEntry.findMany({
          where: {
            workspaceId: ctx.scope.workspaceId,
            projectId: ctx.scope.projectId,
            type: rest.type ?? "article",
            locale: rest.locale,
            AND: [
              { originRef: { path: ["tool"], equals: "cms_draft_create" } },
              { originRef: { path: ["agentId"], equals: principal.agentId } },
              { OR: [
                { originRef: { path: ["workOrderId"], equals: principal.workOrderId } },
                ...(retryRoot ? [
                  { originRef: { path: ["workOrderId"], equals: retryRoot } },
                  { originRef: { path: ["retryRootWorkOrderId"], equals: retryRoot } },
                ] : []),
              ] },
            ],
          },
        });
        let conflicting = false;
        for (const candidate of candidates) {
          const ref = candidate.originRef as { argsHash?: string; workOrderId?: string };
          const sameSites = (await sitesOf(tx, ctx.scope, candidate.id)).sort().join() === [...(rest.siteIds ?? [])].sort().join();
          if (!sameSites) continue;
          if (!candidate.archivedAt && ref.argsHash === argsHash) {
            const draft = await tx.cmsDraft.findFirstOrThrow({ where: { entryId: candidate.id, projectId: ctx.scope.projectId } });
            return { entryId: candidate.id, draftVersion: draft.version, deduplicated: true };
          }
          if (retryRoot && ref.workOrderId !== principal.workOrderId) conflicting = true;
        }
        if (conflicting) throw new DomainError("CMS_AGENT_DRAFT_RETRY_CONFLICT", 409);
      }
      let translationGroupId: string | undefined;
      if (translationOf) {
        const parent = await tx.cmsEntry.findFirst({ where: { id: translationOf, projectId: ctx.scope.projectId, archivedAt: null } });
        if (!parent) throw new DomainError("CMS_ENTRY_NOT_FOUND", 404);
        await assertEditorialTarget(tx, ctx.scope, ctx.principal, { entryId: parent.id });
        if (parent.type !== (rest.type ?? "article")) throw new DomainError("CMS_ORIGIN_MISMATCH", 409);
        translationGroupId = parent.translationGroupId;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cms:translation:${ctx.scope.projectId}:${translationGroupId}:${rest.locale}`}, 0))`;
      }
      const entry = await insertEntry(tx, ctx.scope, {
        type: rest.type ?? "article",
        locale: rest.locale,
        title: rest.title,
        siteIds: rest.siteIds,
        ...(translationGroupId ? { translationGroupId } : {}),
        origin: ctx.channel ? "mcp" : "assistant",
        originRef: { tool: "cms_draft_create", clientId: clientOf(ctx), idempotencyKey, argsHash,
          ...(principal ? {
            agentId: principal.agentId,
            workOrderId: principal.workOrderId,
            ...(retryRoot ? { retryRootWorkOrderId: retryRoot } : {}),
            editorialEvidence: evidence,
          } : {}),
        },
        draft: {
          title: rest.title,
          excerpt: rest.excerpt,
          body: bodyOf(rest),
          seo: rest.seo,
          fields: rest.fields,
          heroAssetId: rest.heroAssetId ?? null,
          termIds: rest.termIds,
          authorIds: rest.authorIds,
        },
      });
      if (evidence) await saveEditorialEvidence(tx, ctx.scope, entry.id, evidence);
      const draft = await tx.cmsDraft.findFirstOrThrow({ where: { entryId: entry.id, projectId: ctx.scope.projectId } });
      return { entryId: entry.id, draftVersion: draft.version, deduplicated: false };
    });
    return { output: draftOutput.parse(result), cards: [] };
  },
});

const updateInput = z.object({ entryId: id, version: z.int().min(1), factIds: z.array(id).max(20).optional(), ...draftContent }).strict();

export const cmsDraftUpdateTool = defineTool({
  name: "cms_draft_update",
  catalog: { title: { en: "Edit article draft", de: "Artikelentwurf bearbeiten" }, summary: { en: "Updates a draft with its current version.", de: "Ändert einen Entwurf mit seiner aktuellen Version." } },
  namespace: "cms",
  description:
    "Change an entry's draft with the draft version read (cms_entry_get); only given fields change. The live article stays as it is until a publication is approved.",
  parameters: modelParameters(updateInput),
  responsesParameters: draftResponsesParameters(updateInput),
  risk: "W0_internal",
  agentMinMode: "draft",
  permission: CMS_COMPOSE,
  feature: shared.feature,
  mcpScopes: shared.mcpScopes,
  mcpProjectRequired: true,
  deferLoading: true,
  exposure: { assistant: false, mcp: true, agent: true },
  outputSchema: draftOutput,
  async execute(ctx, raw) {
    const args = serviceArgs(
      updateInput,
      ctx.principal ? normalizeAgentDraftSeo(raw) : raw,
    ) as z.infer<typeof updateInput>;
    await guard(ctx.scope, CMS_COMPOSE);
    const { entryId, version, text, body, factIds, ...rest } = args;
    const doc = bodyOf({ body, text });
    const result = await userScoped(ctx.scope, async (tx) => {
      await assertEditorialTarget(tx, ctx.scope, ctx.principal, { entryId });
      const handoff = await activeSeoContentWorkOrder(tx, ctx.scope, ctx.principal);
      let changes = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
      if (handoff) {
        if (handoff.mode !== "revision" || entryId !== handoff.entryId || version !== handoff.draftVersion)
          throw new DomainError("SEO_CMS_HANDOFF_TARGET_FORBIDDEN", 403);
        const target = await tx.cmsEntry.findFirstOrThrow({ where: { id: entryId, workspaceId: ctx.scope.workspaceId, projectId: ctx.scope.projectId, archivedAt: null }, select: { slug: true } });
        await assertSeoArticleDraftDestination(tx, ctx.scope, handoff, target.slug);
        const draft = await tx.cmsDraft.findFirstOrThrow({ where: { entryId, workspaceId: ctx.scope.workspaceId, projectId: ctx.scope.projectId }, select: { seo: true } });
        changes = {
          ...(rest.title !== undefined ? { title: rest.title } : {}),
          ...(rest.excerpt !== undefined ? { excerpt: rest.excerpt } : {}),
          seo: {
            ...seoSchema.parse(draft.seo), seoTitle: handoff.document.seoTitle,
            metaDescription: handoff.document.metaDescription,
            ...(handoff.document.primaryKeyword.length <= 80 ? { focusKeyword: handoff.document.primaryKeyword } : {}),
          },
        };
      }
      const evidence = ctx.principal && factIds ? await publicFactEvidence(tx, ctx, factIds) : null;
      const saved = await saveDraft(tx, ctx.scope, entryId, {
        version,
        ...changes,
        ...(doc !== undefined ? { body: doc } : {}),
      });
      if (evidence) await saveEditorialEvidence(tx, ctx.scope, entryId, evidence);
      return saved;
    });
    return { output: draftOutput.parse({ entryId, draftVersion: result.draft.version, deduplicated: false }), cards: [] };
  },
});

const importInput = z
  .object({
    source: z.enum(["drive", "orbit_file"]),
    driveFileId: z.string().trim().min(10).max(100).optional(),
    fileId: id.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    alt: z.array(z.object({ locale, text: z.string().trim().min(1).max(500) }).strict()).max(10).optional(),
  })
  .strict();
const mediaOutput = z.object({ assetId: z.string(), width: z.number(), height: z.number(), duplicate: z.boolean() }).strict();

export const cmsMediaImportTool = defineTool({
  name: "cms_media_import",
  catalog: { title: { en: "Import article image", de: "Artikelbild importieren" }, summary: { en: "Imports an authorized project image.", de: "Importiert ein autorisiertes Projektbild." } },
  namespace: "cms",
  description:
    "Import an image (PNG, JPEG, WebP) into the content media library from the project's Google Drive folder (source=drive, driveFileId) or an Orbit file (source=orbit_file, fileId), with alt text per language. Identical images return the existing assetId.",
  parameters: modelParameters(importInput),
  risk: "W0_internal",
  agentMinMode: "draft",
  permission: CMS_COMPOSE,
  feature: shared.feature,
  mcpScopes: shared.mcpScopes,
  mcpProjectRequired: true,
  openWorld: true,
  deferLoading: true,
  exposure: { assistant: false, mcp: true, agent: true },
  outputSchema: mediaOutput,
  async execute(ctx, raw) {
    const args = serviceArgs(importInput, raw) as z.infer<typeof importInput>;
    await guard(ctx.scope, CMS_COMPOSE);
    const { alt, ...rest } = args;
    const imported = await importAsset(ctx.scope, {
      ...rest,
      ...(alt?.length ? { alt: Object.fromEntries(alt.map((a) => [a.locale, a.text])) } : {}),
    });
    return {
      output: mediaOutput.parse({ assetId: imported.asset.id, width: imported.asset.width, height: imported.asset.height, duplicate: imported.duplicate }),
      cards: [],
    };
  },
});

// -------------------------------------------------------------- proposal

const PROPOSE_NAME = "cms_publish_propose";
const proposeInput = z
  .object({
    entryId: id,
    /** The draft version read; a revision of exactly that draft is proposed. */
    draftVersion: z.int().min(1).optional(),
    changeNote: z.string().max(300).optional(),
    /** ISO time, or local YYYY-MM-DDTHH:MM with an optional IANA timeZone; none: right after approval. */
    at: z.string().max(40).optional(),
    local: z.string().max(16).optional(),
    timeZone: z.string().max(64).optional(),
  })
  .strict();
const proposeOutput = z
  .object({
    status: z.literal("pending_approval"),
    actionRequestId: z.string(),
    deduplicated: z.boolean(),
    expiresAt: z.string(),
    approveUrl: z.string(),
  })
  .strict();

export const cmsPublishProposeTool = defineTool({
  name: PROPOSE_NAME,
  catalog: { title: { en: "Request publication", de: "Veröffentlichung beantragen" }, summary: { en: "Requests a human decision for exact article content.", de: "Beantragt eine menschliche Freigabe des genauen Artikelinhalts." } },
  namespace: "cms",
  description:
    "Propose to publish (or update, or schedule at `at`/`local`) an entry's current draft on its sites. The owner or a content editor decides in Orbit; nothing is public before. Check cms_entry_get's preflight first.",
  parameters: modelParameters(proposeInput),
  risk: "P_proposal",
  permission: CMS_PUBLISH_REQUEST,
  feature: shared.feature,
  mcpScopes: shared.mcpScopes,
  mcpProjectRequired: true,
  deferLoading: true,
  exposure: { assistant: true, mcp: true, agent: true },
  outputSchema: proposeOutput,
  async execute(ctx, raw) {
    const args = serviceArgs(proposeInput, raw) as z.infer<typeof proposeInput>;
    await guard(ctx.scope, CMS_PUBLISH_REQUEST);
    // The requester comes from the call's channel (D-M5-8); the assistant asks as an agent.
    const requester: RequestedBy = ctx.channel
      ? mcpRequester(mcpProposalOrigin(ctx, PROPOSE_NAME), ctx.scope.projectId, args)
      : agentExecutionRequester() ?? { kind: "agent", userId: ctx.scope.userId, agentRunId: ctx.runId };
    const output = await userScoped(ctx.scope, async (tx) => {
      if (await activeSeoContentWorkOrder(tx, ctx.scope, ctx.principal))
        throw new DomainError("SEO_CMS_HANDOFF_DRAFT_ONLY", 403);
      await assertEditorialTarget(tx, ctx.scope, ctx.principal, { entryId: args.entryId, publication: true });
      const principal = ctx.principal;
      const requestHash = principal ? hash(args) : undefined;
      const retryRoot = principal?.retryRootWorkOrderId ?? principal?.retryOfWorkOrderId;
      if (principal) {
        const entry = await lockEntry(tx, ctx.scope, args.entryId);
        const lineage = retryRoot ?? principal.workOrderId;
        const prior = await tx.entity.findFirst({
          where: {
            workspaceId: ctx.scope.workspaceId,
            projectId: ctx.scope.projectId,
            kind: "action_requests",
            AND: [
              { data: { path: ["actionType"], equals: PUBLISH_ACTION } },
              { data: { path: ["payload", "entryId"], equals: args.entryId } },
              { data: { path: ["requestedBy", "agentId"], equals: principal.agentId } },
              { OR: [
                { data: { path: ["requestedBy", "workOrderId"], equals: principal.workOrderId } },
                ...(retryRoot ? [
                  { data: { path: ["requestedBy", "workOrderId"], equals: retryRoot } },
                ] : []),
                { data: { path: ["payload", "agentRequest", "lineage"], equals: lineage } },
              ] },
            ],
          },
          orderBy: { createdAt: "desc" },
        });
        if (prior) {
          const stored = data(prior);
          if (stored.payload?.agentRequest?.argsHash !== requestHash)
            throw new DomainError("CMS_AGENT_APPROVAL_RETRY_CONFLICT", 409);
          if (currentActionRequestStatus(stored) !== "pending")
            throw new DomainError("CMS_AGENT_APPROVAL_ALREADY_DECIDED", 409);
          const draft = await tx.cmsDraft.findFirstOrThrow({
            where: { projectId: ctx.scope.projectId, entryId: entry.id },
          });
          const siteIds = (await sitesOf(tx, ctx.scope, entry.id)).sort();
          if (entry.archivedAt ||
            (args.draftVersion !== undefined && args.draftVersion !== draft.version) ||
            stored.payload.contentHash !== contentHashOf(snapshotOf(entry, draft)) ||
            JSON.stringify(stored.payload.siteIds) !== JSON.stringify(siteIds))
            throw new DomainError("CMS_AGENT_APPROVAL_RETRY_CONFLICT", 409);
          return {
            status: "pending_approval" as const,
            actionRequestId: prior.id,
            deduplicated: true,
            expiresAt: String(stored.expiresAt),
            approveUrl: mcpApproveUrl(ctx.scope.projectId),
          };
        }
      }
      const pending = await pendingRequestFor(tx, ctx.scope, args.entryId);
      if (pending) {
        const row = await tx.entity.findFirstOrThrow({ where: { id: pending.id, projectId: ctx.scope.projectId } });
        const stored = data(row).requestedBy as { argsHash?: string } | undefined;
        if (requester.kind === "mcp" && stored?.argsHash === requester.argsHash)
          return { status: "pending_approval" as const, actionRequestId: pending.id, deduplicated: true, expiresAt: pending.expiresAt, approveUrl: mcpApproveUrl(ctx.scope.projectId) };
        throw new DomainError("CMS_REQUEST_PENDING", 409);
      }
      const { entryId, ...input } = args;
      const result = await requestPublication(tx, ctx.scope, entryId, input, requester,
        principal && requestHash ? { lineage: retryRoot ?? principal.workOrderId, argsHash: requestHash } : undefined,
      );
      const row = await tx.entity.findFirstOrThrow({ where: { id: result.requestId!, projectId: ctx.scope.projectId } });
      return {
        status: "pending_approval" as const,
        actionRequestId: result.requestId!,
        deduplicated: false,
        expiresAt: String(data(row).expiresAt),
        approveUrl: mcpApproveUrl(ctx.scope.projectId),
      };
    });
    return { output: proposeOutput.parse(output), cards: [] };
  },
});

export const cmsTools = [
  cmsEditorialContextTool,
  cmsSitesTool,
  cmsEntriesTool,
  cmsEntryGetTool,
  cmsPublicationStatusTool,
  cmsMediaListTool,
  cmsDraftCreateTool,
  cmsDraftUpdateTool,
  cmsMediaImportTool,
  cmsPublishProposeTool,
];

export const cmsInstructions = [
  "Content (module cms): articles for the project's websites. Read sites with cms_sites, entries with cms_entries and one entry with cms_entry_get (its preflight says what blocks publication). Over MCP, drafts are created with cms_draft_create and changed with cms_draft_update (orbit-doc JSON or plain text), images come in with cms_media_import and need alt text in the article's language.",
  "Publishing is only ever proposed with cms_publish_propose; the owner or a content editor decides in Orbit. Never say an article is live unless cms_publication_status shows it published with a URL.",
];
