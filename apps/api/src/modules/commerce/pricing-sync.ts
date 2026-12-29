import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commercePriceProjection, commercePriceStream } from "../../../../../packages/schemas/src/commerce-pricing.ts";
import { commerceCheckpoint, commerceReconciliationRequest, commerceSyncFailure, commercePage } from "../../../../../packages/schemas/src/commerce.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { EventSubscription } from "../../platform/events/types.ts";
import type { SchedulerContribution } from "../../platform/jobs/types.ts";
import { priceDay, quoteReleasedPrice, SALES_COMMERCE_PRICE_CHANGED } from "../sales/contract.ts";
import { createPagedSnapshot, keyOf, loadStoredProjection, projectionDelta, readSnapshotWindow, refreshCatalog, refreshProjection } from "./catalog-sync.ts";
import { channelWhere } from "./channel-content.ts";
import { hash } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";
import { channelPricingEnabled, livePriceTarget, priceEvaluationCache, priceReleaseNextChange, profileAllowed, type PriceAccess } from "./pricing.ts";
import { readChannel } from "./records.ts";

export const priceStream = commercePriceStream.value;
const id = z.uuid();
export const priceFeedIdentity = z.object({ kind: z.literal("price"), resourceId: id });
export const storedPriceProjection = commercePriceProjection.extend({
  listId: id.nullable(), needsStandard: z.boolean(),
});
type FeedItem = z.output<typeof storedPriceProjection>;
const storedIdentity = priceFeedIdentity.extend({ listId: id.nullable(), needsStandard: z.boolean() });
export const priceChanges = z.strictObject({
  stream: commercePriceStream, cursor: id, limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const priceCheckpoint = commerceCheckpoint.extend({ stream: commercePriceStream });
export const priceReconciliation = commerceReconciliationRequest.extend({ stream: commercePriceStream });
export const priceFailure = commerceSyncFailure.extend({ stream: commercePriceStream });
export const pricePage = commercePage(commercePriceProjection);
export const priceDelta = z.object({
  items: z.array(priceFeedIdentity.extend({
    eventId: id, revision: z.int().positive(),
    operation: z.enum(["upsert", "tombstone"]), payload: commercePriceProjection.optional(),
  })),
  highWatermark: id, nextCursor: id.nullable(),
});

export async function refreshPriceFeed(tx: DbTx, scope: Scope, channelId: string, on = priceDay(), principal?: ApiPrincipal, catalogHead?: number) {
  const where = channelWhere(scope, channelId);
  const channel = await readChannel(tx, scope, channelId);
  const unique = { workspaceId_projectId_channelId_stream: { ...where, stream: priceStream } };
  const state = await tx.commerceSyncState.findUnique({ where: unique });
  let head = state?.sourceRevision ?? 0;
  let after: string | undefined;
  const batchSize = 200;
  const tenant = Prisma.sql`(${where.workspaceId}::uuid, ${where.projectId}::uuid, ${channelId}::uuid)`;
  const priceContextHash = hash([channel.status, channel.accessRevision, channel.account.revision, channel.account.installation.revision]);
  const day = new Date(on);
  let rebuild = !state?.priceCheckedDay || state.priceCheckedDay.getTime() !== day.getTime() ||
    state.priceContextHash !== priceContextHash || state.priceDirtyAll;
  if (catalogHead !== undefined && !rebuild) {
    const prior = state?.priceCatalogRevision;
    if (prior === null || prior === undefined || prior > catalogHead) rebuild = true;
    else if (prior < catalogHead) {
      const oldest = await tx.commerceChannelChange.findFirst({
        where: { ...where, stream: "article-listing" }, orderBy: { revision: "asc" }, select: { revision: true },
      });
      if (!oldest || oldest.revision > prior + 1) rebuild = true;
      else await scheduleCatalogChanges(tx, where, prior, catalogHead);
    }
  }
  while (true) {
    const filter = after ? Prisma.sql`AND id > ${after}::uuid` : Prisma.empty;
    const projectionFilter = after ? Prisma.sql`AND "resourceId" > ${after}::uuid` : Prisma.empty;
    const dirtyFilter = after ? Prisma.sql`AND "targetId" > ${after}::uuid` : Prisma.empty;
    const candidates = rebuild ? Prisma.sql`
      (SELECT id FROM "CommercePriceTarget"
        WHERE ("workspaceId", "projectId", "channelId") = ${tenant} AND NOT withdrawn
        ${filter} ORDER BY id LIMIT ${batchSize})
      UNION
      (SELECT "resourceId" AS id FROM "CommerceCatalogProjection"
        WHERE ("workspaceId", "projectId", "channelId") = ${tenant} AND kind = 'price'
        ${projectionFilter} ORDER BY "resourceId" LIMIT ${batchSize})
    ` : Prisma.sql`
      (SELECT id FROM "CommercePriceTarget"
        WHERE ("workspaceId", "projectId", "channelId") = ${tenant} AND NOT withdrawn AND "nextChangeOn" <= ${day}::date
        ${filter} ORDER BY id LIMIT ${batchSize})
      UNION
      (SELECT "targetId" AS id FROM "CommercePriceDirty"
        WHERE ("workspaceId", "projectId", "channelId") = ${tenant}
        ${dirtyFilter} ORDER BY "targetId" LIMIT ${batchSize})
    `;
    const identities: { id: string }[] = await tx.$queryRaw`
      SELECT id FROM (${candidates}) AS candidates ORDER BY id LIMIT ${batchSize}
    `;
    if (!identities.length) break;
    const ids = identities.map(row => row.id);
    const targets = await tx.commercePriceTarget.findMany({
      where: { ...where, id: { in: ids }, withdrawn: false }, orderBy: { id: "asc" },
      include: { release: { include: { listing: true, profile: true } } },
    });
    const currentItems = new Map<string, FeedItem>();
    const cache = priceEvaluationCache();
    const updates: { id: string; revision: string | null; next: string | null }[] = [];
    for (const target of targets) {
      const { release } = target;
      const live = await livePriceTarget(tx, scope, target, release.profile, release, release.listing, on, undefined, principal, cache);
      const quote = live && quoteReleasedPrice(live.basis, on, { quantity: "1" }, { currentTax: live.tax });
      const revision = live && quote?.status === "resolved" ? live.revision : null;
      const boundary = release.profile.enabled && release.profileRevision === release.profile.revision
        ? priceReleaseNextChange(release, on) : null;
      if (revision !== target.effectiveRevision || boundary !== (target.nextChangeOn?.toISOString().slice(0, 10) ?? null)) {
        updates.push({ id: target.id, revision, next: boundary });
      }
      if (revision && quote?.status === "resolved") {
        const row = {
          kind: "price" as const, resourceId: target.id, listingId: target.listingId, profileId: target.profileId,
          priceRevision: revision, listId: release.profile.listId, needsStandard: quote.fallback,
        };
        currentItems.set(keyOf(row), row);
      }
    }
    if (updates.length) await tx.$executeRaw`
      UPDATE "CommercePriceTarget" AS target SET "effectiveRevision" = patch.revision, "nextChangeOn" = patch."next"
      FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS patch(id uuid, revision text, "next" date)
      WHERE (target."workspaceId", target."projectId", target."channelId") = ${tenant} AND target.id = patch.id
    `;
    head = (await refreshProjection(tx, { channel }, priceStream, ["price"], currentItems, storedIdentity, { resourceId: { in: ids } })).head;
    await tx.commercePriceDirty.deleteMany({ where: { ...where, targetId: { in: ids } } });
    if (ids.length < batchSize) break;
    after = ids.at(-1);
  }
  const update = { priceContextHash, priceCheckedDay: day, priceDirtyAll: false, ...(catalogHead !== undefined && { priceCatalogRevision: catalogHead }) };
  await tx.commerceSyncState.upsert({
    where: unique, create: { ...where, stream: priceStream, sourceRevision: head, ...update }, update,
  });
  return head;
}

export function priceEventVisible(access: PriceAccess, raw: unknown) {
  const result = storedIdentity.safeParse(raw);
  if (!result.success) return false;
  const { listId, needsStandard } = result.data;
  return profileAllowed({ listId, allowStandardPrice: needsStandard }, access)
    && (!needsStandard || access.grant.allowStandardPrice);
}

async function scheduleCatalogChanges(tx: DbTx, where: ReturnType<typeof channelWhere>, from: number, to: number) {
  let after = from;
  while (after < to) {
    const changes = await tx.commerceChannelChange.findMany({
      where: { ...where, stream: "article-listing", revision: { gt: after, lte: to } },
      orderBy: { revision: "asc" }, take: 200, select: { payload: true, revision: true },
    });
    if (!changes.length) break;
    const articles: string[] = [];
    const listings: string[] = [];
    for (const change of changes) {
      const identity = z.object({ kind: z.enum(["article", "listing"]), resourceId: id }).parse(change.payload);
      (identity.kind === "article" ? articles : listings).push(identity.resourceId);
    }
    await tx.$executeRaw`
      INSERT INTO "CommercePriceDirty" ("workspaceId", "projectId", "channelId", "targetId")
      SELECT target."workspaceId", target."projectId", target."channelId", target.id
      FROM "CommercePriceTarget" target JOIN "CommerceListing" listing ON
        (listing."workspaceId", listing."projectId", listing."channelId", listing.id) =
        (target."workspaceId", target."projectId", target."channelId", target."listingId")
      WHERE (target."workspaceId", target."projectId", target."channelId") =
        (${where.workspaceId}::uuid, ${where.projectId}::uuid, ${where.channelId}::uuid)
        AND NOT target.withdrawn AND (listing.id = ANY(${listings}::uuid[]) OR listing."articleId" = ANY(${articles}::uuid[]))
      ON CONFLICT DO NOTHING
    `;
    after = changes.at(-1)!.revision;
  }
}

export async function authorizedPriceHead(tx: DbTx, access: PriceAccess) {
  const head = await refreshCatalog(tx, access.principal, access);
  return refreshPriceFeed(tx, access.principal.scope, access.channel.id, priceDay(), access.principal, head);
}

async function visiblePriceItems(tx: DbTx, access: PriceAccess, ids: { kind: string; resourceId: string }[]) {
  const stored = await loadStoredProjection(tx, access, ids, storedPriceProjection);
  return new Map([...stored].filter(([, item]) => priceEventVisible(access, item))
    .map(([key, { listId: _listId, needsStandard: _standard, ...item }]) => [key, item]));
}

export function makePriceSnapshot(tx: DbTx, principal: ApiPrincipal, access: PriceAccess, head: number, ref: string) {
  const where = channelWhere(principal.scope, access.channel.id);
  return createPagedSnapshot(tx, principal, access, head, ref, priceStream, async snapshotId => {
    let after: string | undefined;
    const batch = 512;
    while (true) {
      const rows: { resourceId: string; payload: Prisma.JsonValue }[] = await tx.commerceCatalogProjection.findMany({
        where: { ...where, kind: "price", ...(after && { resourceId: { gt: after } }) },
        orderBy: { resourceId: "asc" }, take: batch, select: { resourceId: true, payload: true },
      });
      const entries = rows.filter(row => priceEventVisible(access, row.payload)).map(row => ({
        ...commerceTenant(principal), snapshotId, entryKey: "price:" + row.resourceId, payload: commercePriceProjection.strip().parse(row.payload),
      }));
      if (entries.length) await tx.commerceSyncSnapshotEntry.createMany({ data: entries });
      if (rows.length < batch) break;
      after = rows.at(-1)!.resourceId;
    }
  });
}

export async function readPriceSnapshotPage(tx: DbTx, access: PriceAccess, snapshotId: string, after: string | undefined, limit: number) {
  const window = await readSnapshotWindow(tx, access, snapshotId, priceStream, after, limit, commercePriceProjection);
  const items = await visiblePriceItems(tx, access, window.items);
  return { items: window.items.flatMap(item => items.get(keyOf(item)) ?? []), nextCursor: window.nextCursor };
}

export function readPriceDelta(tx: DbTx, access: PriceAccess, head: number, cursor: string, limit: number) {
  return projectionDelta(tx, access, head, cursor, limit, priceStream, commercePriceProjection, priceFeedIdentity,
    ids => visiblePriceItems(tx, access, ids), payload => priceEventVisible(access, payload));
}
export const priceScheduler: SchedulerContribution = {
  async sweep(tx, scope, at) {
    if (!channelPricingEnabled()) return { queued: 0 };
    const due = await tx.commercePriceTarget.findMany({
      where: { ...commerceTenant(scope), withdrawn: false, nextChangeOn: { lte: new Date(priceDay(at)) } },
      distinct: ["channelId"], select: { channelId: true }, orderBy: { channelId: "asc" }, take: 10,
    });
    for (const { channelId } of due) await refreshPriceFeed(tx, scope, channelId, priceDay(at));
    return { queued: 0 };
  },
  async nextDueAt(tx, scope) {
    if (!channelPricingEnabled()) return null;
    const target = await tx.commercePriceTarget.findFirst({
      where: { ...commerceTenant(scope), withdrawn: false, nextChangeOn: { not: null } },
      orderBy: { nextChangeOn: "asc" }, select: { nextChangeOn: true },
    });
    return target?.nextChangeOn ?? null;
  },
};

export const priceRefreshSubscriber: EventSubscription = {
  name: "commerce.pricing_refresh",
  types: [SALES_COMMERCE_PRICE_CHANGED],
  enabled: channelPricingEnabled,
  async handler(tx, scope, event) {
    const { articleId, channelId } = z.object({ articleId: id.optional(), channelId: id.optional() }).parse(event.data);
    const today = new Date(priceDay());
    await tx.commercePriceTarget.updateMany({
      where: {
        ...commerceTenant(scope), channelId, withdrawn: false,
        ...(articleId && { release: { listing: { articleId } } }),
        OR: [{ nextChangeOn: null }, { nextChangeOn: { gt: today } }],
      },
      data: { nextChangeOn: today },
    });
  },
};
