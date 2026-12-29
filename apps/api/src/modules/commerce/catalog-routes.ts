import { listingContentIssue } from "./workspace-readiness.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceExternalId, commercePage, commerceReceiptView, commerceSnapshotView, commerceState } from "../../../../../packages/schemas/src/commerce.ts";
import {
  catalogStream, commerceAssignmentBatch, commerceAssignmentStatus, commerceCatalogArticle, commerceCatalogCheckpoint,
  commerceCatalogDelta, commerceCatalogItem, commerceCatalogReconciliation, commerceCatalogSnapshot,
  commerceListingCreate, commerceListingEdit, commerceListingView, commercePublicationReport, commerceSubjectKind,
} from "../../../../../packages/schemas/src/commerce-catalog.ts";
import { commerceCatalogReferences } from "../inventory/contract.ts";
import { requireApiScope, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { page, pageParams } from "../../platform/http/v1.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import {
  activeListingChannel, assignArticles, channelCatalog, createListing, editListing, listingView,
  reportPublication, resolveListing, subjectChannels,
} from "./catalog.ts";
import { makeCatalogSnapshot, readCatalogDelta, readCatalogSnapshotPage, refreshCatalog } from "./catalog-sync.ts";
import { commerceTenant, requireCommerceChannel } from "./contract.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";
import { commerceNotFound } from "./records.ts";
import { finishMachine, machineOptions, writeMachine } from "./routes.ts";
import { commerceScopes } from "./scopes.ts";
import { readReconciliation, reconcileStream, saveStreamCheckpoint } from "./sync.ts";

const id = z.uuid().toLowerCase();
const params = (req: FastifyRequest) => req.params as Record<string, unknown>;
const pathId = (req: FastifyRequest, key: string) => id.parse(params(req)[key]);
const native = "/api/projects/:projectId/commerce/catalog";
const machine = "/api/v1/commerce/channels/:channelId";
const sync = `${machine}/catalog-sync`;
const queryPage = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(512).optional(),
});
const querySearch = queryPage.extend({ q: z.string().trim().max(120).optional() });
const queryArticles = querySearch.extend({ variantGroupId: id.optional() });
const queryListings = querySearch.extend({ articleId: id.optional(), status: commerceState.optional() });
const nativeListings = queryListings.extend({
  channelId: id.optional(),
  observed: z.enum(["published", "error", "unknown", "pending", "unpublished"]).optional(),
  readiness: z.literal("blocked").optional(),
});
const nativeAssignments = querySearch.extend({ channelId: id.optional(), status: commerceAssignmentStatus.optional() });
const referenceQuery = z.strictObject({
  externalProductId: commerceExternalId.optional(), externalVariantId: commerceExternalId.optional(),
  externalListingId: commerceExternalId.optional(), externalSku: commerceExternalId.optional(),
  identifierKind: z.string().regex(/^[a-z][a-z0-9_.-]{0,59}$/u).optional(), identifierValue: commerceExternalId.optional(),
}).refine((value) => Boolean(value.identifierKind) === Boolean(value.identifierValue));
const changesQuery = z.strictObject({ stream: catalogStream, cursor: id, limit: z.coerce.number().int().min(1).max(100).default(20) });
const reconciliation = commerceReceiptView.extend({
  stream: catalogStream, result: z.object({ comparedRevision: z.int().nonnegative(), behind: z.boolean(), needsSnapshot: z.boolean() }).nullable(),
});

function paginate(query: z.infer<typeof queryPage>, resource: string) {
  const { limit, after } = pageParams(query, 100, 25);
  const context = hash([resource, { ...query, cursor: undefined, limit: undefined }]);
  const cursor = after && z.strictObject({ id, context: z.literal(context) }).safeParse(after);
  if (cursor && !cursor.success) throw new DomainError("CURSOR_INVALID", 400);
  const position = cursor?.data?.id;
  return { limit, position, encode: (item: { id: string }) => ({ id: item.id, context }) };
}

function listPage<T extends { id: string }>(rows: T[], query: z.infer<typeof queryPage>, resource: string) {
  const { limit, position, encode } = paginate(query, resource);
  const selected = rows.filter((entry) => !position || entry.id > position).sort((a, b) => a.id.localeCompare(b.id));
  return page(selected.slice(0, limit + 1), limit, (row) => row, encode);
}

const includesText = (values: (string | null)[], text: string | undefined) =>
  !text || values.some((value) => value?.toLocaleLowerCase().includes(text.toLocaleLowerCase()));

export const commerceCatalogRoutes: RoutesContribution = ({ app, auth }) => {
  async function local<T>(req: FastifyRequest, write: boolean, work: (tx: DbTx, scope: Scope) => Promise<T>) {
    const scope = await scopeFor(auth, req, pathId(req, "projectId"), write ? COMMERCE_MANAGE : COMMERCE_READ);
    return (write ? scoped : scopedRead)(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "commerce");
      return work(tx, scope);
    });
  }

  app.get(`${native}/channels`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => local(req, false, async (tx, scope) => {
    await commerceCatalogReferences(tx, scope, [], [], "member");
    const query = querySearch.parse(req.query);
    const { limit, position, encode } = paginate(query, scope.projectId);
    const items = await tx.commerceChannel.findMany({
      where: {
        ...commerceTenant(scope), status: "active", account: { status: "active", installation: { status: "active" } },
        ...(position && { id: { gt: position } }), ...(query.q && { name: { contains: query.q, mode: "insensitive" } }),
      },
      select: { id: true, name: true, kind: true }, orderBy: { id: "asc" }, take: limit + 1,
    });
    return { ...page(items, limit, (row) => row, encode), canManage: can(moduleScope(scope, "commerce"), COMMERCE_MANAGE) };
  }));
  app.get(`${native}/subjects/:kind/:subjectId`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => local(req, false, async (tx, scope) => ({
    ...await subjectChannels(tx, scope, commerceSubjectKind.parse(params(req).kind), pathId(req, "subjectId")),
    canManage: can(moduleScope(scope, "commerce"), COMMERCE_MANAGE),
  })));
  app.post(`${native}/assignments`, { bodyLimit: 256 * 1024 }, (req) =>
    local(req, true, (tx, scope) => assignArticles(tx, scope, commerceAssignmentBatch.parse(req.body))));
  app.get(`${native}/assignments`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => local(req, false, async (tx, scope) => {
    const query = nativeAssignments.parse(req.query);
    const { limit, position, encode } = paginate(query, scope.projectId);
    const tenant = commerceTenant(scope);
    const rows = await tx.commerceArticleAssignment.findMany({
      where: {
        ...tenant, channelId: query.channelId, status: query.status ?? { not: "removed" },
        ...(position && { id: { gt: position } }),
        ...(query.q && { channel: { name: { contains: query.q, mode: "insensitive" } } }),
      },
      include: { channel: { select: { name: true, kind: true } } }, orderBy: { id: "asc" }, take: limit + 1,
    });
    const native = await commerceCatalogReferences(tx, scope,
      rows.filter(({ subjectKind }) => subjectKind === "article").map(({ subjectId }) => subjectId),
      rows.filter(({ subjectKind }) => subjectKind === "variant-group").map(({ subjectId }) => subjectId), "member");
    const names = new Map([...native.groups, ...native.articles].map(({ id, name }) => [id, name]));
    return page(rows, limit, (row) => ({
      id: row.id, subjectId: row.subjectId, subjectKind: row.subjectKind, subjectName: names.get(row.subjectId) ?? null,
      channelId: row.channelId, channelName: row.channel.name, kind: row.channel.kind, status: row.status,
    }), encode);
  }));
  app.get(`${native}/listings`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => local(req, false, async (tx, scope) => {
    const query = nativeListings.parse(req.query);
    const { limit, position, encode } = paginate(query, scope.projectId);
    const text = query.q && { contains: query.q, mode: "insensitive" as const };
    if (query.readiness && loadConfig().ORBIT_COMMERCE_CHANNEL_CONTENT !== "true") throw commerceNotFound();
    // Authorize Inventory before loading or evaluating listing facts.
    await commerceCatalogReferences(tx, scope, [], [], "member");
    const read = (after?: string) => tx.commerceListing.findMany({
      where: {
        ...commerceTenant(scope), channelId: query.channelId, articleId: query.articleId,
        status: query.readiness ? "active" : query.status, observedState: query.observed,
        ...(query.readiness && { desiredState: "published" }),
        ...(after && { id: { gt: after } }),
        ...(text && { OR: [
          { externalSku: text }, { externalProductId: text }, { externalListingId: text }, { channel: { name: text } },
        ] }),
      },
      include: { channel: { select: { name: true, kind: true } } }, orderBy: { id: "asc" }, take: limit + 1,
    });
    let cursor = position;
    const rows: Awaited<ReturnType<typeof read>> = [];
    const issues = new Map<string, string>();
    do {
      const current = await read(cursor);
      for (const row of current) {
        const issue = query.readiness ? await listingContentIssue(tx, scope, row) : null;
        if (!query.readiness || issue) rows.push(row);
        if (issue) issues.set(row.id, issue);
      }
      cursor = current.length === limit + 1 ? current.at(-1)?.id : undefined;
    } while (query.readiness && cursor && rows.length <= limit);
    const native = await commerceCatalogReferences(tx, scope, rows.map(({ articleId }) => articleId), [], "member");
    const articleById = new Map(native.articles.map((article) => [article.id, article]));
    return page(rows, limit, (row) => ({
      ...listingView(row, undefined, articleById.get(row.articleId)?.variantGroupId),
      articleName: articleById.get(row.articleId)?.name ?? null, channelName: row.channel.name, kind: row.channel.kind,
      readinessIssue: issues.get(row.id) ?? null,
    }), encode);
  }));
  app.post(`${native}/listings`, (req, reply) => local(req, true, async (tx, scope) =>
    reply.code(201).send(await createListing(tx, scope, commerceListingCreate.parse(req.body)))));
  app.patch(`${native}/listings/:listingId`, (req) => local(req, true, (tx, scope) =>
    editListing(tx, scope, pathId(req, "listingId"), commerceListingEdit.parse(req.body))));

  async function authorizeCatalog(
    tx: DbTx, principal: ApiPrincipal, req: FastifyRequest, cap: "catalog.read" | "listing.read" | "listing.report",
    lifecycle: "active" | "withdrawal" = "active",
  ) {
    requireApiScope(principal, commerceScopes.channelRead);
    const access = await requireCommerceChannel(tx, principal, pathId(req, "channelId"), cap, lifecycle);
    if (!access.effective.includes("channel.read")) throw commerceNotFound();
    if (cap === "listing.report") {
      requireApiScope(principal, commerceScopes.listingRead);
      if (!access.effective.includes("listing.read")) throw commerceNotFound();
    }
    return access;
  }
  async function readCatalog(tx: DbTx, principal: ApiPrincipal, req: FastifyRequest, cap: "catalog.read" | "listing.read" | "listing.report") {
    const access = await authorizeCatalog(tx, principal, req, cap);
    const channel = await activeListingChannel(tx, principal.scope, access.channel.id);
    return { channel, catalog: await channelCatalog(tx, principal.scope, channel, "authorized-connector") };
  }

  app.get(`${machine}/articles`, machineOptions(commercePage(commerceCatalogArticle), { query: queryArticles, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.catalogRead, async (tx, principal) => {
      const { catalog, channel } = await readCatalog(tx, principal, req, "catalog.read");
      const query = queryArticles.parse(req.query);
      const rows = [...catalog.articles.values()].map(({ view }) => view).filter((row) =>
        (!query.variantGroupId || row.variantGroupId === query.variantGroupId) && includesText([row.sku, row.name], query.q));
      return listPage(rows, query, `${channel.id}:articles`);
    }));
  app.get(`${machine}/articles/:articleId`, machineOptions(commerceCatalogArticle, { delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.catalogRead, async (tx, principal) => {
      const access = await authorizeCatalog(tx, principal, req, "catalog.read");
      const articleId = pathId(req, "articleId");
      const channel = await activeListingChannel(tx, principal.scope, access.channel.id);
      const catalog = await channelCatalog(tx, principal.scope, channel, "authorized-connector", [articleId]);
      const article = catalog.articles.get(articleId);
      if (!article) throw commerceNotFound();
      return article.view;
    }));
  app.get(`${machine}/articles/:articleId/variants`, machineOptions(commercePage(commerceCatalogArticle), { query: querySearch, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.catalogRead, async (tx, principal) => {
      const { catalog, channel } = await readCatalog(tx, principal, req, "catalog.read");
      const query = querySearch.parse(req.query);
      const ref = pathId(req, "articleId");
      const parent = catalog.articles.get(ref)?.view;
      const group = parent?.variantGroupId ?? ref;
      const variants = [...catalog.articles.values()].map(({ view }) => view).filter((row) => row.variantGroupId === group);
      if (!parent && !variants.length) throw commerceNotFound();
      return listPage(variants.filter((row) => includesText([row.sku, row.name], query.q)), query, `${channel.id}:variants:${ref}`);
    }));

  app.get(`${machine}/listings`, machineOptions(commercePage(commerceListingView), { query: queryListings, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.listingRead, async (tx, principal) => {
      const { catalog, channel } = await readCatalog(tx, principal, req, "listing.read");
      const query = queryListings.parse(req.query);
      const rows = catalog.listings.filter((row) =>
        (!query.articleId || query.articleId === row.articleId) && (!query.status || query.status === row.status)
        && includesText([row.externalSku, row.externalProductId, row.externalListingId], query.q));
      const listings = rows.map((row) => {
        const article = catalog.articles.get(row.articleId)!;
        return listingView(row, article.version, article.view.variantGroupId);
      });
      return listPage(listings, query, `${channel.id}:listings`);
    }));
  app.get(`${machine}/listings/:listingId`, machineOptions(commerceListingView, { delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.listingRead, async (tx, principal) => {
      const { catalog } = await readCatalog(tx, principal, req, "listing.read");
      const listing = catalog.listings.find(({ id }) => id === pathId(req, "listingId"));
      if (!listing) throw commerceNotFound();
      const article = catalog.articles.get(listing.articleId)!;
      return listingView(listing, article.version, article.view.variantGroupId);
    }));
  app.get(`${machine}/listing-references`, machineOptions(commerceListingView, { query: referenceQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.listingRead, async (tx, principal) => {
      const { catalog } = await readCatalog(tx, principal, req, "listing.read");
      const { identifierKind, identifierValue, ...references } = referenceQuery.parse(req.query);
      if (!identifierKind && !Object.values(references).some(Boolean)) throw new DomainError("COMMERCE_REFERENCE_REQUIRED", 422);
      const listing = resolveListing(catalog.listings, {
        ...references, ...(identifierKind && identifierValue && { externalIdentifiers: [{ kind: identifierKind, value: identifierValue }] }),
      });
      if (!listing) throw commerceNotFound();
      const article = catalog.articles.get(listing.articleId)!;
      return listingView(listing, article.version, article.view.variantGroupId);
    }));
  app.put(`${machine}/listings/:listingId/publication-report`, machineOptions(commerceListingView, { body: commercePublicationReport }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.listingReport, async (tx, principal) => {
      const { catalog } = await readCatalog(tx, principal, req, "listing.report");
      const listing = catalog.listings.find(({ id }) => id === pathId(req, "listingId"));
      if (!listing) throw commerceNotFound();
      const article = catalog.articles.get(listing.articleId)!;
      const report = commercePublicationReport.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({ status: 200, body: await reportPublication(tx, principal, listing, article, report) }));
    }));

  async function syncAccess(tx: DbTx, principal: ApiPrincipal, req: FastifyRequest, kind: "read" | "report", withdrawal = false) {
    requireApiScope(principal, commerceScopes.catalogRead);
    requireApiScope(principal, commerceScopes.listingRead);
    const access = await authorizeCatalog(tx, principal, req, "catalog.read", withdrawal ? "withdrawal" : "active");
    if (!access.effective.includes("listing.read") || !access.effective.includes(`sync.${kind}`)) throw commerceNotFound();
    return access;
  }
  app.post(`${sync}/snapshots`, machineOptions(commerceSnapshotView, { body: commerceCatalogSnapshot, status: 202 }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "report");
      commerceCatalogSnapshot.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await makeCatalogSnapshot(tx, principal, access, await refreshCatalog(tx, principal, access), String(req.headers["idempotency-key"])),
      }));
    }));
  app.get(`${sync}/snapshots/:snapshotId/items`, machineOptions(commercePage(commerceCatalogItem), { query: queryPage, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "read");
      const { cursor, limit = 25 } = queryPage.parse(req.query);
      await refreshCatalog(tx, principal, access);
      return readCatalogSnapshotPage(tx, access, pathId(req, "snapshotId"), cursor, limit);
    }));
  app.get(`${sync}/changes`, machineOptions(commerceCatalogDelta, { query: changesQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "read", true);
      const { cursor, limit } = changesQuery.parse(req.query);
      return readCatalogDelta(tx, access, await refreshCatalog(tx, principal, access), cursor, limit);
    }));
  app.post(`${sync}/checkpoints`, machineOptions(commerceReceiptView, { body: commerceCatalogCheckpoint }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "report");
      const input = commerceCatalogCheckpoint.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 200, body: await saveStreamCheckpoint(tx, principal, access, input, await refreshCatalog(tx, principal, access)),
      }));
    }));
  app.post(`${sync}/reconciliations`, machineOptions(reconciliation, { body: commerceCatalogReconciliation, status: 202 }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "report");
      const input = commerceCatalogReconciliation.parse(req.body);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await reconcileStream(tx, principal, access, input, await refreshCatalog(tx, principal, access)),
      }));
    }));
  app.get(`${sync}/reconciliations/:receiptId`, machineOptions(reconciliation, { delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "read");
      return readReconciliation(tx, principal, access, pathId(req, "receiptId"), catalogStream.value);
    }));
};
