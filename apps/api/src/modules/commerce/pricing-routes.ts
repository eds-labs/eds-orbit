import { z } from "zod";
import { decimalToMicros } from "../../../../../packages/money/src/index.ts";
import type { FastifyRequest } from "fastify";
import { scoped, scopedRead, type DbTx, type Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceExternalPriceReport, commercePriceApproval, commercePriceBatchApproval, commercePriceProfileInput,
  commercePriceSelection, commercePriceStream, commerceReleasedPrice,
} from "../../../../../packages/schemas/src/commerce-pricing.ts";
import { salesPriceDay } from "../../../../../packages/schemas/src/sales-pricing.ts";
import { commerceReceiptView, commerceSnapshotView } from "../../../../../packages/schemas/src/commerce.ts";
import { COMMERCE_PRICING_READ } from "../../platform/api-keys/keys.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { page, pageParams } from "../../platform/http/v1.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { commerceCatalogReferences } from "../inventory/contract.ts";
import { PRICING_APPROVE, PRICING_READ } from "../sales/contract.ts";
import { catalogDelta, catalogSnapshot, catalogSnapshotPage } from "./catalog-sync.ts";
import { channelWhere } from "./channel-content.ts";
import { commerceTenant } from "./contract.ts";
import { changePriceListGrant } from "./key-management.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";
import {
  approvePrice, authorizePriceChannel, channelPricingEnabled, effectivePriceForMember, previewPrice, readPriceForSelection,
  savePriceProfile, withdrawPrice,
} from "./pricing.ts";
import {
  authorizedPriceFeed, priceChanges, priceCheckpoint, priceDelta, priceEventVisible, priceFailure,
  priceFeedIdentity, pricePage, priceReconciliation, priceStream, refreshPriceFeed, storedPriceProjection,
} from "./pricing-sync.ts";
import { commerceConflict, commerceNotFound } from "./records.ts";
import { finishMachine, machineOptions, writeMachine } from "./routes.ts";
import { commerceScopes } from "./scopes.ts";
import { readCursor, readReconciliation, reconcileStream, reportStreamFailure, saveStreamCheckpoint } from "./sync.ts";

const id = z.uuid().toLowerCase();
const field = (req: FastifyRequest, key: string) => id.parse((req.params as Record<string, unknown>)[key]);
const native = "/api/projects/:projectId/commerce/pricing";
const machine = "/api/v1/commerce/channels/:channelId";
const sync = `${machine}/price-sync`;
const priceQuery = commercePriceSelection.extend({ profileId: id, on: salesPriceDay.optional() });
const snapshotQuery = z.strictObject({ stream: commercePriceStream, schemaRevision: z.literal(1) });
const pageQuery = z.strictObject({
  cursor: z.string().max(512).optional(), limit: z.coerce.number().int().min(1).max(100).default(25),
});
const nativeListings = pageQuery.extend({
  channelId: id.optional(), articleId: id.optional(), profileId: id.optional(),
  articleIds: z.string().max(3700).transform((value) => z.array(id).min(1).max(100).parse(value.split(","))).optional(),
  q: z.string().trim().max(120).optional(), status: z.enum(["missing", "released", "invalid"]).optional(),
});
const reconcileView = commerceReceiptView.extend({
  stream: commercePriceStream,
  result: z.object({ comparedRevision: z.int().nonnegative(), behind: z.boolean(), needsSnapshot: z.boolean() }).nullable(),
});
const reportResult = z.strictObject({ priceRevision: z.string(), sequence: z.int().positive(), observedAt: z.iso.datetime({ offset: true }) });
const readConfig = { config: { orbitReadOnlyModuleCheck: true } } as const;

export const commercePricingRoutes: RoutesContribution = ({ app, auth }) => {
  async function local<T>(req: FastifyRequest, write: boolean, work: (tx: DbTx, scope: Scope) => Promise<T>) {
    if (!channelPricingEnabled()) throw commerceNotFound();
    const scope = await scopeFor(auth, req, field(req, "projectId"), write ? COMMERCE_MANAGE : COMMERCE_READ);
    authorize(moduleScope(scope, "sales"), write ? PRICING_APPROVE : PRICING_READ);
    return (write ? scoped : scopedRead)(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "commerce");
      await assertModuleEnabled(tx, scope, "sales");
      await commerceCatalogReferences(tx, scope, [], [], "member");
      return work(tx, scope);
    });
  }

  app.get(`${native}/profiles`, readConfig, (req) => local(req, false, async (tx, scope) => {
    const { channelId } = z.strictObject({ channelId: id.optional() }).parse(req.query);
    const items = await tx.commercePriceProfile.findMany({
      where: { ...commerceTenant(scope), channelId },
      include: { channel: { select: { name: true, currency: true } } },
      orderBy: [{ channelId: "asc" }, { audience: "asc" }, { currency: "asc" }], take: 200,
    });
    return { items, canManage: can(moduleScope(scope, "commerce"), COMMERCE_MANAGE) && can(moduleScope(scope, "sales"), PRICING_APPROVE) };
  }));
  app.put(`${native}/channels/:channelId/profile`, (req) => local(req, true, async (tx, scope) => {
    const channelId = field(req, "channelId");
    const result = await savePriceProfile(tx, scope, channelId, commercePriceProfileInput.parse(req.body));
    await refreshPriceFeed(tx, scope, channelId);
    return result;
  }));
  app.put(`${native}/profiles`, (req) => local(req, true, async (tx, scope) => {
    const { items } = z.strictObject({
      items: z.array(commercePriceProfileInput.safeExtend({ channelId: id })).min(1).max(20),
    }).parse(req.body);
    const identities = new Set(items.map(({ channelId, audience, currency }) => `${channelId}:${audience}:${currency}`));
    if (identities.size !== items.length) throw new DomainError("COMMERCE_PRICE_DUPLICATE_TARGET", 422);
    const saved = [];
    for (const { channelId, ...input } of items) saved.push(await savePriceProfile(tx, scope, channelId, input));
    for (const channelId of new Set(items.map((item) => item.channelId))) await refreshPriceFeed(tx, scope, channelId);
    return { items: saved };
  }));
  app.patch(`${native}/keys/:keyId/channels/:channelId/grant`, (req) => local(req, true, (tx, scope) => {
    const input = z.strictObject({
      expectedRevision: z.int().positive(), salesPriceListIds: z.array(id).max(20), allowStandardPrice: z.boolean(),
    }).parse(req.body);
    return changePriceListGrant(tx, scope, field(req, "keyId"), field(req, "channelId"), input);
  }));
  app.get(`${native}/listings`, readConfig, (req) => local(req, false, async (tx, scope) => {
    const query = nativeListings.parse(req.query);
    const { limit, after } = pageParams(query, 100, 25);
    const context = hash([scope.projectId, { ...query, cursor: undefined, limit: undefined }]);
    const cursor = after ? z.strictObject({ id, context: z.literal(context) }).parse(after) : undefined;
    const profiles = query.profileId ? await tx.commercePriceProfile.findMany({
      where: { ...commerceTenant(scope), id: query.profileId, channelId: query.channelId }, select: { id: true, channelId: true, revision: true },
    }) : [];
    if ((query.profileId && !profiles.length) || (query.status && !query.profileId)) throw commerceNotFound();
    const profile = profiles[0];
    const tenant = commerceTenant(scope);
    const targetFilter = profile ? priceStatusFilter(profile.id, profile.revision, query.status) : undefined;
    const match = query.q && { contains: query.q, mode: "insensitive" as const };
    const rows = await tx.commerceListing.findMany({
      where: {
        ...tenant, channelId: profile?.channelId ?? query.channelId, articleId: query.articleIds ? { in: query.articleIds, equals: query.articleId } : query.articleId,
        status: "active", desiredState: "published", ...(cursor && { id: { gt: cursor.id } }),
        ...(match && { OR: [{ externalSku: match }, { externalListingId: match }, { channel: { name: match } }] }),
        ...targetFilter,
      },
      include: { channel: { select: { name: true } } }, orderBy: { id: "asc" }, take: limit + 1,
    });
    const [articles, states] = await Promise.all([
      commerceCatalogReferences(tx, scope, rows.map(({ articleId }) => articleId), [], "member"),
      tx.commercePriceTarget.findMany({ where: {
        ...tenant, listingId: { in: rows.map(({ id }) => id) }, profileId: query.profileId,
      }, include: { release: { include: { profile: true } } } }),
    ]);
    const names = new Map(articles.articles.map(({ id, name }) => [id, name]));
    const listingById = new Map(rows.map((row) => [row.id, row]));
    const quotes = new Map(await Promise.all(states.map(async (target) => [
      target.id, await effectivePriceForMember(tx, scope, target, target.release.profile, target.release, listingById.get(target.listingId)!),
    ] as const)));
    return page(rows, limit, (row) => ({
      id: row.id, articleId: row.articleId, channelId: row.channelId, channelName: row.channel.name,
      title: names.get(row.articleId) ?? null, externalSku: row.externalSku,
      prices: states.filter(({ listingId }) => listingId === row.id)
        .map(({ id, profileId, releaseVersion, effectiveRevision, withdrawn, reportedPrice, lastReportedAt, release }) => ({
          profileId, releaseVersion,
          status: !withdrawn && quotes.get(id)?.status === "resolved" ? "released" : "invalid",
          priceRevision: effectiveRevision, quote: quotes.get(id) ?? null,
          observedPrice: reportedPrice, lastReportedAt, approvedAt: release.approvedAt,
        })),
    }), ({ id }) => ({ id, context }));
  }));
  app.get(`${native}/listings/:listingId/preview`, readConfig, (req) => local(req, false, (tx, scope) => {
    const { profileId, on, ...selection } = priceQuery.parse(req.query);
    return previewPrice(tx, scope, field(req, "listingId"), profileId, selection, undefined, on);
  }));
  app.post(`${native}/listings/:listingId/approve`, (req) => local(req, true, async (tx, scope) => {
    const result = await approvePrice(tx, scope, field(req, "listingId"), commercePriceApproval.parse(req.body));
    await refreshPriceFeed(tx, scope, result.channelId);
    return result;
  }));
  app.post(`${native}/approve`, (req) => local(req, true, async (tx, scope) => {
    const { items } = commercePriceBatchApproval.parse(req.body);
    if (new Set(items.map(({ listingId, profileId }) => `${listingId}:${profileId}`)).size !== items.length)
      throw new DomainError("COMMERCE_PRICE_DUPLICATE_TARGET", 422);
    const result = [];
    for (const { listingId, ...input } of items) result.push(await approvePrice(tx, scope, listingId, input));
    for (const id of new Set(result.map(({ channelId }) => channelId))) await refreshPriceFeed(tx, scope, id);
    return { items: result };
  }));
  app.post(`${native}/listings/:listingId/withdraw`, (req) => local(req, true, async (tx, scope) => {
    const { profileId, version } = z.strictObject({ profileId: id, version: z.int().positive() }).parse(req.body);
    const target = await withdrawPrice(tx, scope, field(req, "listingId"), profileId, version);
    await refreshPriceFeed(tx, scope, target.channelId);
    return { id: target.id };
  }));

  app.get(`${machine}/listings/:listingId/price`, machineOptions(commerceReleasedPrice, { query: commercePriceSelection, delivery: true }), (req, reply) =>
    finishMachine(req, reply, COMMERCE_PRICING_READ, async (tx, principal) => {
      const access = await authorizePriceChannel(tx, principal, field(req, "channelId"));
      return readPriceForSelection(tx, principal, access, commercePriceSelection.parse(req.query), { listingId: field(req, "listingId") });
    }));
  app.put(`${machine}/listings/:listingId/price-report`, machineOptions(reportResult, { body: commerceExternalPriceReport }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.pricingReport, async (tx, principal) => {
      const access = await authorizePriceChannel(tx, principal, field(req, "channelId"));
      if (!access.effective.includes("pricing.report")) throw commerceNotFound();
      const listingId = field(req, "listingId");
      const input = commerceExternalPriceReport.parse(req.body);
      const current = await readPriceForSelection(tx, principal, access, {
        currency: input.currency, unit: input.unit, quantity: input.quantity,
      }, { listingId, profileId: input.profileId });
      return writeMachine(req, reply, tx, principal, async () => {
        const where = { ...channelWhere(principal.scope, access.channel.id), listingId, profileId: input.profileId };
        const target = await tx.commercePriceTarget.findFirst({ where });
        if (!target || current.priceRevision !== input.expectedPriceRevision) throw commerceConflict();
        const key = {
          ...channelWhere(principal.scope, access.channel.id), installationId: access.installation.id,
          kind: "price-observation", requestRef: hash([listingId, input.profileId, input.eventRef]),
        };
        const payloadHash = hash(input);
        const previous = await tx.commerceInboxReceipt.findFirst({ where: key });
        if (previous) {
          if (previous.payloadHash !== payloadHash) throw commerceConflict();
          return { status: 200, body: reportResult.parse(previous.result) };
        }
        if (BigInt(input.sequence) <= target.reportedSequence) throw commerceConflict();
        const result = { priceRevision: current.priceRevision, sequence: input.sequence, observedAt: input.observedAt };
        const targetAmount = input.basis === "gross" ? current.unitGross : current.unitNet;
        const matchesTarget = targetAmount === null ? null : decimalToMicros(targetAmount) === decimalToMicros(input.amount);
        await tx.commercePriceTarget.update({
          where: { ...where, id: target.id },
          data: { reportedSequence: BigInt(input.sequence), reportedPrice: { ...input, matchesTarget }, lastReportedAt: new Date() },
        });
        await tx.commerceInboxReceipt.create({ data: { ...key, payloadHash, keyId: principal.keyId, state: "applied", result } });
        await audit(tx, principal.scope, "commerce.pricing.observed", listingId, { profileId: input.profileId, revision: current.priceRevision });
        return { status: 200, body: result };
      });
    }));

  async function feed(tx: DbTx, principal: Parameters<typeof authorizePriceChannel>[1], req: FastifyRequest, write = false, withdrawal = false) {
    const access = await authorizePriceChannel(tx, principal, field(req, "channelId"), withdrawal ? "withdrawal" : "active");
    if (!access.effective.includes(write ? "sync.report" : "sync.read")) throw commerceNotFound();
    return { access, projection: await authorizedPriceFeed(tx, access) };
  }
  app.post(`${sync}/snapshots`, machineOptions(commerceSnapshotView, { body: snapshotQuery, status: 202 }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      snapshotQuery.parse(req.body);
      const { access, projection } = await feed(tx, principal, req, true);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await catalogSnapshot(tx, principal, access, projection, String(req.headers["idempotency-key"]), priceStream),
      }));
    }));
  app.get(`${sync}/snapshots/:snapshotId/items`, machineOptions(pricePage, { query: pageQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const { access, projection } = await feed(tx, principal, req);
      const query = pageQuery.parse(req.query);
      return catalogSnapshotPage(tx, access, projection, field(req, "snapshotId"), query.cursor, query.limit, priceStream, commerceReleasedPriceProjection);
    }));
  app.get(`${sync}/changes`, machineOptions(priceDelta, { query: priceChanges, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const { access, projection } = await feed(tx, principal, req, false, true);
      const query = priceChanges.parse(req.query);
      return catalogDelta(tx, access, projection, query.cursor, query.limit, priceStream,
        commerceReleasedPriceProjection, priceFeedIdentity, (item) => priceEventVisible(access, item));
    }));
  app.post(`${sync}/checkpoints`, machineOptions(commerceReceiptView, { body: priceCheckpoint }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const { access, projection } = await feed(tx, principal, req, true, true);
      return writeMachine(req, reply, tx, principal, async () => {
        const input = priceCheckpoint.parse(req.body);
        const cursor = await readCursor(tx, access, input.appliedCursor, priceStream, projection.head);
        const body = await saveStreamCheckpoint(tx, principal, access, input, projection.head);
        const recorded = await tx.commerceCatalogProjection.findMany({
          where: { ...channelWhere(principal.scope, access.channel.id), kind: "price", revision: { lte: cursor.revision } },
          select: { resourceId: true },
        });
        const eligible = new Set(recorded.map(({ resourceId }) => resourceId));
        for (const row of projection.items.values()) if (eligible.has(row.resourceId))
          await tx.commercePriceTarget.updateMany({
            where: { ...channelWhere(principal.scope, access.channel.id), id: row.resourceId,
              effectiveRevision: row.priceRevision, OR: [{ syncedRevision: null }, { syncedRevision: { not: row.priceRevision } }],
            },
            data: { syncedRevision: row.priceRevision, lastSyncedAt: new Date() },
          });
        return { status: 200, body };
      });
    }));
  app.put(`${sync}/status`, machineOptions(commerceReceiptView, { body: priceFailure }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const { access, projection } = await feed(tx, principal, req, true);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 200, body: await reportStreamFailure(tx, principal, access, priceFailure.parse(req.body), projection.head),
      }));
    }));
  app.post(`${sync}/reconciliations`, machineOptions(reconcileView, { body: priceReconciliation }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const { access, projection } = await feed(tx, principal, req, true);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 200, body: await reconcileStream(tx, principal, access, priceReconciliation.parse(req.body), projection.head),
      }));
    }));
  app.get(`${sync}/reconciliations/:receiptId`, machineOptions(reconcileView, { delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await authorizePriceChannel(tx, principal, field(req, "channelId"));
      if (!access.effective.includes("sync.read")) throw commerceNotFound();
      return readReconciliation(tx, principal, access, field(req, "receiptId"), priceStream);
    }));
};

const commerceReleasedPriceProjection = storedPriceProjection.omit({ listId: true, needsStandard: true });
function priceStatusFilter(profileId: string, revision: number, status: "missing" | "released" | "invalid" | undefined): Prisma.CommerceListingWhereInput | undefined {
  const hasTarget = { profileId, targets: { some: {} } };
  const effective = { profileId, profileRevision: revision, targets: { some: { withdrawn: false, effectiveRevision: { not: null } } } };
  if (status === "missing") return { priceReleases: { none: hasTarget } };
  if (status === "released") return { priceReleases: { some: effective } };
  if (status === "invalid") return { priceReleases: { some: hasTarget, none: effective } };
  return undefined;
}
