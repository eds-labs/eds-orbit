import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commercePriceProjection, commercePriceStream } from "../../../../../packages/schemas/src/commerce-pricing.ts";
import { commerceCheckpoint, commerceReconciliationRequest, commerceSyncFailure, commercePage } from "../../../../../packages/schemas/src/commerce.ts";
import { DomainError } from "../../platform/shared.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { EventSubscription } from "../../platform/events/types.ts";
import type { SchedulerContribution } from "../../platform/jobs/types.ts";
import { priceDay, quoteReleasedPrice, SALES_COMMERCE_PRICE_CHANGED } from "../sales/contract.ts";
import { keyOf, refreshProjection } from "./catalog-sync.ts";
import { channelWhere } from "./channel-content.ts";
import { commerceTenant } from "./contract.ts";
import { channelPricingEnabled, livePriceTarget, priceReleaseNextChange, profileAllowed, type PriceAccess } from "./pricing.ts";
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

export async function refreshPriceFeed(tx: DbTx, scope: Scope, channelId: string, on = priceDay(), principal?: ApiPrincipal) {
  const where = channelWhere(scope, channelId);
  const channel = await readChannel(tx, scope, channelId);
  const items = new Map<string, FeedItem>();
  const targets = await tx.commercePriceTarget.findMany({
    where: { ...where, withdrawn: false }, orderBy: { id: "asc" }, take: 2001,
    include: { release: { include: { listing: true, profile: true } } },
  });
  if (targets.length > 2000) throw new DomainError("COMMERCE_PRICE_FEED_LIMIT", 409);
  for (const target of targets) {
    const { release } = target;
    const live = await livePriceTarget(tx, scope, target, release.profile, release, release.listing, on, undefined, principal);
    const quote = live && quoteReleasedPrice(live.basis, on, { quantity: "1" }, { currentTax: live.tax });
    const revision = live && quote?.status === "resolved" ? live.revision : null;
    const boundary = release.profile.enabled && release.profileRevision === release.profile.revision
      ? priceReleaseNextChange(release, on) : null;
    const next = boundary ? new Date(boundary) : null;
    if (revision !== target.effectiveRevision || next?.getTime() !== target.nextChangeOn?.getTime()) {
      await tx.commercePriceTarget.update({
        where: { ...where, id: target.id },
        data: { effectiveRevision: revision, nextChangeOn: next },
      });
    }
    if (revision && quote?.status === "resolved") {
      const row = {
        kind: "price" as const, resourceId: target.id, listingId: target.listingId, profileId: target.profileId,
        priceRevision: revision, listId: release.profile.listId, needsStandard: quote.fallback,
      };
      items.set(keyOf(row), row);
    }
  }
  return refreshProjection(tx, { channel }, priceStream, ["price"], items, storedIdentity);
}

export function priceEventVisible(access: PriceAccess, raw: unknown) {
  const result = storedIdentity.safeParse(raw);
  if (!result.success) return false;
  const { listId, needsStandard } = result.data;
  return profileAllowed({ listId, allowStandardPrice: needsStandard }, access)
    && (!needsStandard || access.grant.allowStandardPrice);
}

export async function authorizedPriceFeed(tx: DbTx, access: PriceAccess) {
  const feed = await refreshPriceFeed(tx, access.principal.scope, access.channel.id, priceDay(), access.principal);
  const items = new Map([...feed.items].filter(([, item]) => priceEventVisible(access, item))
    .map(([key, { listId: _listId, needsStandard: _standard, ...item }]) => [key, item]));
  return { ...feed, items };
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
