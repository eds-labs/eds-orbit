import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commercePage, commerceReceiptView, commerceSnapshotView,
} from "../../../../../packages/schemas/src/commerce.ts";
import {
  approvedChannelContent, channelContentStream, channelLocale, channelReadiness, contentId, contentOverrideWrite,
  contentPolicyWrite, mappingEntry, mappingWrite, taxonomyAttribute, taxonomyCategory, taxonomyReport, taxonomyReceipt,
} from "../../../../../packages/schemas/src/commerce-content.ts";
import { commerceSubjectKind } from "../../../../../packages/schemas/src/commerce-catalog.ts";
import { commerceCatalogReferences, commerceNativeTaxonomy, commerceVariantGroupMedia, contentLanguages } from "../inventory/contract.ts";
import { requireApiScope, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { page, pageParams } from "../../platform/http/v1.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import { catalogDelta, catalogSnapshot, catalogSnapshotPage } from "./catalog-sync.ts";
import { channelWhere, prepareChannelContent, readContentPolicy, readOverride, writeContentPolicy, writeOverride } from "./channel-content.ts";
import { channelContentEnabled } from "./content-feature.ts";
import { deliverContent } from "./content-approval.ts";
import { createChannelMediaRelease, revokeChannelMediaRelease } from "./content-media.ts";
import {
  contentCheckpoint, contentFeedDelta, contentFeedIdentity, contentFeedItem, contentFeedPage, contentReconciliation, refreshContentFeed,
} from "./content-sync.ts";
import { requireCommerceChannel } from "./contract.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";
import { commerceNotFound, readChannel } from "./records.ts";
import { finishMachine, machineOptions, writeMachine } from "./routes.ts";
import { commerceScopes } from "./scopes.ts";
import { readReconciliation, reconcileStream, saveStreamCheckpoint } from "./sync.ts";
import { activeTaxonomy, decideTaxonomy, mappingValidity, receiveTaxonomy, reportView, writeMappings } from "./taxonomy.ts";

const p = (req: FastifyRequest) => req.params as Record<string, unknown>;
const id = (req: FastifyRequest, name: string) => contentId.parse(p(req)[name]);
const channel = (req: FastifyRequest) => id(req, "channelId");
const native = "/api/projects/:projectId/commerce/channels/:channelId";
const machine = "/api/v1/commerce/channels/:channelId";
const sync = `${machine}/content-sync`;
const stream = channelContentStream.value;
const readOnly = { config: { orbitReadOnlyModuleCheck: true as const } };
const articleQuery = z.strictObject({ listingId: contentId.optional(), locale: channelLocale.optional() });
const pageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().max(512).optional(),
});
const taxonomyQuery = pageQuery.extend({ q: z.string().trim().max(120).optional() });
const mappingKind = z.enum(["category", "attribute"]);
const mappingQuery = taxonomyQuery.extend({
  kind: mappingKind.optional(), state: z.enum(["valid", "missing", "invalid"]).optional(),
});
const changesQuery = z.strictObject({
  cursor: contentId, stream: channelContentStream, limit: z.coerce.number().int().min(1).max(100).default(25),
});
const reconcileView = commerceReceiptView.extend({
  stream: channelContentStream, result: z.object({ comparedRevision: z.int().nonnegative(), behind: z.boolean(), needsSnapshot: z.boolean() }).nullable(),
});
const mediaView = approvedChannelContent.pick({ articleId: true, listingId: true, version: true, revision: true, locale: true, media: true });

function paged<T>(values: T[], query: z.infer<typeof pageQuery>, key: (value: T) => string, context: unknown) {
  const { limit, after } = pageParams(query, 100, 25);
  const scope = hash(context);
  const parsed = after && z.strictObject({ key: z.string(), scope: z.literal(scope) }).safeParse(after);
  if (parsed && !parsed.success) throw new DomainError("CURSOR_INVALID", 400);
  const position = parsed?.data?.key;
  const rows = [...values].sort((a, b) => key(a).localeCompare(key(b), "en"));
  const start = position ? rows.findIndex((value) => key(value) === position) + 1 : 0;
  if (position && start === 0) throw new DomainError("CURSOR_INVALID", 400);
  return page(rows.slice(start, start + limit + 1), limit, (row) => row, (row) => ({ key: key(row), scope }));
}

export const commerceContentRoutes: RoutesContribution = ({ app, auth }) => {
  async function local<T>(req: FastifyRequest, write: boolean, work: (tx: DbTx, scope: Scope, channelId: string) => Promise<T>) {
    const scope = await scopeFor(auth, req, id(req, "projectId"), write ? COMMERCE_MANAGE : COMMERCE_READ);
    return (write ? scoped : scopedRead)(scope.workspaceId, scope.projectId, async (tx) => {
      if (!channelContentEnabled()) throw commerceNotFound();
      await assertModuleEnabled(tx, scope, "commerce");
      const channelId = channel(req);
      await readChannel(tx, scope, channelId);
      await commerceCatalogReferences(tx, scope, [], [], "member");
      return work(tx, scope, channelId);
    });
  }

  app.get(`${native}/content-policy`, readOnly, (req) => local(req, false, async (tx, scope, channelId) => ({
    ...await readContentPolicy(tx, scope, channelId), availableLocales: (await contentLanguages(tx, scope)).languages,
  })));
  app.put(`${native}/content-policy`, (req) => local(req, true, (tx, scope, channelId) => {
    const { expectedRevision, ...policy } = contentPolicyWrite.parse(req.body);
    return writeContentPolicy(tx, scope, channelId, policy, expectedRevision);
  }));
  app.get(`${native}/content/:kind/:subjectId`, readOnly, (req) => local(req, false, async (tx, scope, channelId) => {
    const kind = commerceSubjectKind.parse(p(req).kind);
    const subjectId = id(req, "subjectId");
    const { locale } = articleQuery.parse(req.query);
    const current = await readOverride(tx, scope, channelId, kind, subjectId);
    if (kind === "variant-group") {
      const row = await tx.commerceArticleAssignment.findFirst({ where: { ...channelWhere(scope, channelId), subjectKind: kind, subjectId, status: "active" } });
      if (!row) throw commerceNotFound();
      const [languages, active, nativeMedia] = await Promise.all([
        contentLanguages(tx, scope), activeTaxonomy(tx, scope, channelId), commerceVariantGroupMedia(tx, scope, subjectId),
      ]);
      const exclusive = await tx.commerceChannelMediaRelease.findMany({
        where: { ...channelWhere(scope, channelId), assignmentId: { in: nativeMedia.map(({ id }) => id) }, revokedAt: null },
        select: { id: true, assignmentId: true, versionId: true },
      });
      return { ...current, locales: languages.languages, taxonomy: active.taxonomy,
        mediaOptions: [
          ...nativeMedia.flatMap(({ id, release }) => release ? [{ id: release.id, assignmentId: id, versionId: release.versionId, channelOnly: false }] : []),
          ...exclusive.map((row) => ({ ...row, channelOnly: true })),
        ],
        nativeMedia: nativeMedia.map((media) => ({
          id: media.id, versionId: media.currentVersion.id, kind: media.kind, role: media.role, fileName: media.currentVersion.file?.name,
        })),
      };
    }
    const ready = await prepareChannelContent(tx, scope, channelId, subjectId, "member");
    return { ...current, ...await ready.resolve(locale ?? ready.locales[0]!), locales: ready.configuredLocales, policy: ready.policy,
      nativeMedia: ready.native.gallery.items.map(({ media }) => ({
        id: media.id, versionId: media.currentVersion.id, kind: media.kind, role: media.role, fileName: media.currentVersion.file?.name,
      })),
      taxonomy: ready.taxonomy.taxonomy };
  }));
  app.put(`${native}/content/:kind/:subjectId`, { bodyLimit: 256 * 1024 }, (req) => local(req, true, (tx, scope, channelId) => {
    const { expectedRevision, data } = contentOverrideWrite.parse(req.body);
    return writeOverride(tx, scope, channelId, commerceSubjectKind.parse(p(req).kind), id(req, "subjectId"), data, expectedRevision);
  }));
  app.post(`${native}/media-releases`, (req) => local(req, true, async (tx, scope, channelId) => {
    const { assignmentId, versionId } = z.strictObject({ assignmentId: contentId, versionId: contentId }).parse(req.body);
    const row = await createChannelMediaRelease(tx, scope, channelId, assignmentId, versionId);
    return { id: row.id, assignmentId, versionId };
  }));
  app.delete(`${native}/media-releases/:releaseId`, (req, reply) => local(req, true, async (tx, scope, channelId) => {
    await revokeChannelMediaRelease(tx, scope, channelId, id(req, "releaseId"));
    return reply.code(204).send();
  }));

  app.get(`${native}/taxonomy`, readOnly, (req) => local(req, false, async (tx, scope, channelId) => {
    const current = await activeTaxonomy(tx, scope, channelId);
    return { ...current.taxonomy, revision: current.revision };
  }));
  app.get(`${native}/taxonomy/reports`, readOnly, (req) => local(req, false, async (tx, scope, channelId) => {
    const query = pageQuery.parse(req.query);
    const reports = await tx.commerceTaxonomyReport.findMany({
      where: { ...channelWhere(scope, channelId), status: "pending" }, orderBy: { sourceSequence: "desc" }, take: 20,
      select: { id: true, sourceRevision: true, sourceSequence: true, status: true, parts: true,
        chunks: true, taxonomy: true, channelId: true, createdAt: true, confirmedAt: true, mode: true, baseRevision: true, workspaceId: true, projectId: true },
    });
    return paged(reports.map(reportView), query, (row) => row.id, [channelId, "reports"]);
  }));
  app.get(`${native}/taxonomy/reports/:reportId`, readOnly, (req) => local(req, false, async (tx, scope, channelId) => {
    const row = await tx.commerceTaxonomyReport.findFirst({ where: { ...channelWhere(scope, channelId), id: id(req, "reportId") } });
    if (!row) throw commerceNotFound();
    return { ...reportView(row), taxonomy: row.taxonomy };
  }));
  app.post(`${native}/taxonomy/reports/:reportId/decision`, (req) => local(req, true, (tx, scope, channelId) =>
    decideTaxonomy(tx, scope, channelId, id(req, "reportId"), z.strictObject({ accept: z.boolean() }).parse(req.body).accept)));
  app.get(`${native}/taxonomy/mappings`, readOnly, (req) => local(req, false, async (tx, scope, channelId) => {
    const query = mappingQuery.parse(req.query);
    const { taxonomy, revision } = await activeTaxonomy(tx, scope, channelId);
    const kind = query.kind ?? "category";
    const { limit, after } = pageParams(query, 100, 25);
    const context = hash([channelId, kind, revision, query.q, query.state]);
    const cursor = after && z.strictObject({ key: contentId, scope: z.literal(context) }).safeParse(after);
    if (cursor && !cursor.success) throw new DomainError("CURSOR_INVALID", 400);
    let position = cursor?.data?.key;
    const matches = [];
    const size = query.state ? 100 : limit + 1;
    while (matches.length <= limit) {
      const rows = await commerceNativeTaxonomy(tx, scope, kind, { after: position, search: query.q, limit: size });
      if (!rows.length) break;
      const mappings = await tx.commerceTaxonomyMapping.findMany({
        where: { ...channelWhere(scope, channelId), kind, nativeId: { in: rows.map(({ id }) => id) } },
      });
      const byId = new Map(mappings.map((row) => [row.nativeId, row]));
      for (const row of rows) {
        const mapping = byId.get(row.id);
        const data = mapping?.data ?? null;
        const present = data && (kind === "category" ? (data as { ids: string[] }).ids.length : (data as { targets: unknown[] }).targets.length);
        const state = present ? mappingValidity(kind, data, taxonomy) ? "valid" : "invalid" : "missing";
        if (!query.state || query.state === state) matches.push({ ...row, revision: mapping?.revision ?? 0, data, state });
      }
      position = rows.at(-1)?.id;
      if (rows.length < size) break;
    }
    return page(matches.slice(0, limit + 1), limit, (row) => row, ({ id }) => ({ key: id, scope: context }));
  }));
  app.put(`${native}/taxonomy/mappings/:kind`, { bodyLimit: 256 * 1024 }, (req) => local(req, true, (tx, scope, channelId) => {
    const entries = z.array(mappingWrite).min(1).max(100).refine((rows) => new Set(rows.map(({ nativeId }) => nativeId)).size === rows.length).parse(req.body);
    return writeMappings(tx, scope, channelId, mappingKind.parse(p(req).kind), entries);
  }));

  async function machineAccess(tx: DbTx, principal: ApiPrincipal, req: FastifyRequest,
    capabilities: string[], withdrawal = false) {
    if (!channelContentEnabled()) throw commerceNotFound();
    const access = await requireCommerceChannel(tx, principal, channel(req), "channel.read", withdrawal ? "withdrawal" : "active");
    if (capabilities.some((cap) => !access.effective.includes(cap))) throw commerceNotFound();
    return access;
  }
  async function machineArticle(tx: DbTx, principal: ApiPrincipal, req: FastifyRequest, media: boolean) {
    if (media) requireApiScope(principal, "inventory:media.read");
    const access = await machineAccess(tx, principal, req, ["catalog.read", "listing.read", ...(media ? ["media.read"] : [])]);
    const query = articleQuery.parse(req.query);
    return deliverContent(tx, principal.scope, access.channel.id, id(req, "articleId"), {
      ...query, includeMedia: access.effective.includes("media.read"),
    });
  }
  app.get(`${machine}/articles/:articleId/content`, machineOptions(approvedChannelContent, { query: articleQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.catalogRead, (tx, principal) => machineArticle(tx, principal, req, false)));
  app.get(`${machine}/articles/:articleId/media`, machineOptions(mediaView, { query: articleQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.catalogRead, async (tx, principal) => mediaView.parse(await machineArticle(tx, principal, req, true))));
  app.get(`${machine}/articles/:articleId/readiness`, machineOptions(channelReadiness, { query: articleQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.catalogRead, async (tx, principal) => (await machineArticle(tx, principal, req, false)).readiness));
  for (const [kind, schema] of [["categories", taxonomyCategory], ["attributes", taxonomyAttribute]] as const) {
    app.get(`${machine}/taxonomy/${kind}`, machineOptions(commercePage(schema as z.ZodType).extend({ revision: z.string().nullable() }), { query: taxonomyQuery, delivery: true }),
      (req, reply) => finishMachine(req, reply, commerceScopes.taxonomyRead, async (tx, principal) => {
        const access = await machineAccess(tx, principal, req, ["taxonomy.read"]);
        const active = await activeTaxonomy(tx, principal.scope, access.channel.id);
        const query = taxonomyQuery.parse(req.query);
        const rows = active.taxonomy[kind].filter(({ name, id }) => !query.q || `${id} ${name}`.toLowerCase().includes(query.q.toLowerCase()));
        return { ...paged(rows, query, ({ id }) => id, [access.channel.id, kind, active.revision, query.q]), revision: active.revision };
      }));
  }
  app.get(`${machine}/taxonomy/mappings`, machineOptions(commercePage(mappingEntry).extend({ revision: z.string().nullable() }), { query: mappingQuery, delivery: true }),
    (req, reply) => finishMachine(req, reply, commerceScopes.taxonomyRead, async (tx, principal) => {
      const access = await machineAccess(tx, principal, req, ["taxonomy.read", "catalog.read"]);
      const where = channelWhere(principal.scope, access.channel.id);
      const query = mappingQuery.parse(req.query);
      const [active, rows] = await Promise.all([
        activeTaxonomy(tx, principal.scope, access.channel.id),
        tx.commerceTaxonomyMapping.findMany({ where: { ...where, kind: query.kind } }),
      ]);
      const items = rows.filter(({ nativeId }) => !query.q || nativeId.includes(query.q.toLowerCase())).map((row) => {
        const kind = mappingKind.parse(row.kind);
        return mappingEntry.parse({ ...row, valid: mappingValidity(kind, row.data, active.taxonomy) });
      }).filter(({ valid }) => !query.state || (query.state === "valid" ? valid : query.state === "invalid" && !valid));
      return { ...paged(items, query, ({ kind, nativeId }) => `${kind}:${nativeId}`, [where.channelId, active.revision, query.kind, query.state, query.q]), revision: active.revision };
    }));
  app.post(`${machine}/taxonomy/reports`, machineOptions(taxonomyReceipt, { body: taxonomyReport, status: 202 }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.taxonomyReport, async (tx, principal) => {
      const access = await machineAccess(tx, principal, req, ["taxonomy.report"]);
      const input = taxonomyReport.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({ status: 202, body: await receiveTaxonomy(tx, principal.scope, access.channel.id, input) }));
    }));

  const syncAccess = (tx: DbTx, principal: ApiPrincipal, req: FastifyRequest, mode: "read" | "report", withdrawal = false) =>
    machineAccess(tx, principal, req, ["taxonomy.read", "catalog.read", "listing.read", `sync.${mode}`], withdrawal);
  app.post(`${sync}/snapshots`, machineOptions(commerceSnapshotView, { body: z.strictObject({ stream: channelContentStream }), status: 202 }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "report");
      z.strictObject({ stream: channelContentStream }).parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await catalogSnapshot(tx, principal, access, await refreshContentFeed(tx, principal, access), String(req.headers["idempotency-key"]), stream),
      }));
    }));
  app.get(`${sync}/snapshots/:snapshotId/items`, machineOptions(contentFeedPage, { query: pageQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "read");
      const { cursor, limit = 25 } = pageQuery.parse(req.query);
      return catalogSnapshotPage(tx, access, await refreshContentFeed(tx, principal, access), id(req, "snapshotId"), cursor, limit, stream, contentFeedItem);
    }));
  app.get(`${sync}/changes`, machineOptions(contentFeedDelta, { query: changesQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "read", true);
      const { cursor, limit } = changesQuery.parse(req.query);
      return catalogDelta(tx, access, await refreshContentFeed(tx, principal, access), cursor, limit, stream, contentFeedItem, contentFeedIdentity);
    }));
  app.post(`${sync}/checkpoints`, machineOptions(commerceReceiptView, { body: contentCheckpoint }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "report");
      const input = contentCheckpoint.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 200, body: await saveStreamCheckpoint(tx, principal, access, input, (await refreshContentFeed(tx, principal, access)).head),
      }));
    }));
  app.post(`${sync}/reconciliations`, machineOptions(reconcileView, { body: contentReconciliation, status: 202 }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "report");
      const input = contentReconciliation.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await reconcileStream(tx, principal, access, input, (await refreshContentFeed(tx, principal, access)).head),
      }));
    }));
  app.get(`${sync}/reconciliations/:receiptId`, machineOptions(reconcileView, { delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "read");
      return readReconciliation(tx, principal, access, id(req, "receiptId"), stream);
    }));
};
