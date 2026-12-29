import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { commercePriceSelection } from "../../../../../packages/schemas/src/commerce-pricing.ts";
import type { SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing.ts";
import type { CommercePricingAccess } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../platform/shared.ts";
import { priceDay } from "../sales/contract.ts";
import { channelWhere } from "./channel-content.ts";
import { authorizePriceChannel, livePriceTarget, priceEvaluationCache, profileAllowed, readPriceForSelection } from "./pricing.ts";
import { commerceNotFound } from "./records.ts";

type PriceListCandidate = Prisma.CommercePriceTargetGetPayload<{ include: { release: { include: { listing: true } } } }>;

function currentChannel(query: { channelId?: string | undefined; on: string }) {
  if (!query.channelId || query.on !== priceDay()) throw commerceNotFound();
  return query.channelId;
}

export const commercePricingAccess: CommercePricingAccess = {
  async lists(tx, principal, query) {
    const channelId = currentChannel(query);
    const access = await authorizePriceChannel(tx, principal, channelId);
    const where = channelWhere(principal.scope, channelId);
    const profiles = await tx.commercePriceProfile.findMany({ where: { ...where, currency: query.currency, enabled: true } });
    const lists = new Map<string, SalesPriceListRevision>();
    for (const profile of profiles.filter((item) => profileAllowed(item, access))) {
      let after: string | undefined;
      const batch = 100;
      while (true) {
        const targets: PriceListCandidate[] = await tx.commercePriceTarget.findMany({
          where: { ...where, profileId: profile.id, withdrawn: false, ...(after && { id: { gt: after } }), release: {
            profileRevision: profile.revision, listing: { status: "active", desiredState: "published" },
          } },
          include: { release: { include: { listing: true } } }, orderBy: { id: "asc" }, take: batch,
        });
        const cache = priceEvaluationCache();
        for (const target of targets) {
          const live = await livePriceTarget(tx, principal.scope, target, profile, target.release, target.release.listing, query.on, access, principal, cache);
          if (!live) continue;
          const id = profile.listId ?? (access.grant.allowStandardPrice ? live.basis.standardListId : null);
          const list = live.segment.inputs.lists.find((item) => item.listId === id);
          if (list && (!lists.has(list.listId) || lists.get(list.listId)!.version < list.version)) lists.set(list.listId, list);
        }
        if (targets.length < batch) break;
        after = targets.at(-1)!.id;
      }
    }
    return { context: access.priceExposure, items: [...lists.values()].sort((a, b) => a.listId.localeCompare(b.listId)) };
  },
  async quote(tx: DbTx, principal, input) {
    const channelId = currentChannel(input);
    const access = await authorizePriceChannel(tx, principal, channelId);
    try {
      return await readPriceForSelection(tx, principal, access, commercePriceSelection.parse({
        currency: input.currency, quantity: input.quantity, unit: input.unit, listId: input.listId,
      }), { articleId: input.articleId }, input.on);
    } catch (error) {
      if (error instanceof DomainError && error.code === "COMMERCE_PRICE_UNAVAILABLE") return null;
      throw error;
    }
  },
};
