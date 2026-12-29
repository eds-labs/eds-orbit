import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../platform/shared.ts";
import { prepareChannelContent } from "./channel-content.ts";
import { commerceTenant } from "./contract.ts";
import { effectivePriceForMember } from "./pricing.ts";

type Listing = Prisma.CommerceListingGetPayload<{}>;

export async function memberListingPrices(tx: DbTx, scope: Scope, rows: readonly Listing[], profileId?: string) {
  const targets = await tx.commercePriceTarget.findMany({
    where: { ...commerceTenant(scope), listingId: { in: rows.map(row => row.id) }, profileId },
    include: { release: { include: { profile: true } } },
  });
  const listings = new Map(rows.map(row => [row.id, row]));
  const states = await Promise.all(targets.map(async target => {
    const { id, listingId, profileId, releaseVersion, effectiveRevision, withdrawn, reportedPrice, lastReportedAt, release } = target;
    const quote = await effectivePriceForMember(tx, scope, target, release.profile, release, listings.get(listingId)!);
    return {
      id, listingId, profileId, releaseVersion,
      status: !withdrawn && quote?.status === "resolved" ? "released" as const : "invalid" as const,
      priceRevision: effectiveRevision, quote,
      observedPrice: reportedPrice, lastReportedAt, approvedAt: release.approvedAt,
    };
  }));
  return states;
}

export async function listingContentIssue(tx: DbTx, scope: Scope, row: Pick<Listing, "channelId" | "articleId">) {
  try {
    const content = await prepareChannelContent(tx, scope, row.channelId, row.articleId, "member");
    if (!content.policy.enabled) return null;
    for (const locale of content.locales) {
      const result = await content.resolve(locale);
      if (!result.content.readiness.ready) return result.content.readiness.issues[0]?.code ?? "not_ready";
    }
    return null;
  } catch (error) {
    if (error instanceof DomainError && (error.status === 404 || error.status === 422)) return "listing_content_unavailable";
    throw error;
  }
}
