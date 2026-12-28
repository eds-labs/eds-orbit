import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { z } from "zod";
import { approvedChannelContent, effectiveChannelContent } from "../../../../../packages/schemas/src/commerce-content.ts";
import { commerceMediaEligibility } from "../inventory/contract.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { channelWhere, contentEligibility, prepareChannelContent } from "./channel-content.ts";
import { resolveChannelMediaRelease } from "./content-media.ts";
import { commerceNotFound } from "./records.ts";
import type { Listing } from "./catalog.ts";

const payloadSchema = z.array(effectiveChannelContent).min(1).max(16);

export async function sealContent(tx: DbTx, scope: Scope, listing: Listing) {
  const { channelId, articleId } = listing;
  const draft = await prepareChannelContent(tx, scope, channelId, articleId, "member");
  if (!draft.eligibility.eligible) throw commerceNotFound();
  const payload = [];
  for (const locale of draft.locales) {
    const { content } = await draft.resolve(locale);
    if (draft.policy.enabled && !content.readiness.ready) throw new DomainError("COMMERCE_CONTENT_NOT_READY", 409);
    payload.push(content);
  }
  const normalized = payloadSchema.parse(payload);
  const digest = hash(normalized);
  const where = channelWhere(scope, channelId);
  const current = await tx.$queryRaw<{ value: string; locale: string; articleId: string; groupId: string | null }[]>`
    SELECT entry.value -> 'fields' ->> 'slug' AS value, entry.value ->> 'locale' AS locale,
           l."articleId", entry.value ->> 'variantGroupId' AS "groupId"
    FROM "CommerceListing" l
    JOIN "CommerceContentApproval" a ON a."workspaceId" = l."workspaceId" AND a."projectId" = l."projectId"
      AND a."channelId" = l."channelId" AND a."listingId" = l.id AND a.version = l."contentVersion"
    CROSS JOIN LATERAL jsonb_array_elements(a.payload) entry
    WHERE l."workspaceId" = ${where.workspaceId}::uuid AND l."projectId" = ${where.projectId}::uuid
      AND l."channelId" = ${channelId}::uuid AND l.status = 'active' AND l."desiredState" = 'published'
      AND l."articleId" <> ${articleId}::uuid AND entry.value -> 'fields' ->> 'slug' IS NOT NULL
  `;
  if (normalized.some(({ fields: { slug }, locale, variantGroupId }) => slug && current.some((row) =>
    row.locale === locale && row.value === slug && (!variantGroupId || variantGroupId !== row.groupId))))
    throw new DomainError("COMMERCE_CONTENT_SLUG_CONFLICT", 409);
  if (digest === listing.contentDigest && listing.contentVersion !== null) {
    return { contentVersion: listing.contentVersion, contentDigest: digest };
  }
  const contentVersion = (listing.contentVersion ?? 0) + 1;
  await tx.commerceContentApproval.create({
    data: { ...where, articleId, listingId: listing.id, version: contentVersion, digest, payload: JSON.parse(JSON.stringify(normalized)), approvedBy: scope.userId },
  });
  await audit(tx, scope, "commerce.content.approved", listing.id, { channelId, articleId, version: contentVersion, digest });
  return { contentVersion, contentDigest: digest };
}

export async function publishedContent(tx: DbTx, scope: Scope, channelId: string, articleId: string, listingId?: string) {
  const where = channelWhere(scope, channelId);
  const matches = await tx.commerceListing.findMany({
    where: { ...where, articleId, id: listingId, status: "active", desiredState: "published", contentVersion: { not: null } },
    take: 2,
  });
  if (matches.length > 1) throw new DomainError("COMMERCE_LISTING_REQUIRED", 409);
  const listing = matches[0];
  if (!listing || listing.contentVersion === null || !listing.contentDigest) throw commerceNotFound();
  const row = await tx.commerceContentApproval.findFirst({
    where: { ...where, articleId, listingId: listing.id, version: listing.contentVersion, digest: listing.contentDigest },
  });
  if (!row) throw commerceNotFound();
  return { listing, content: payloadSchema.parse(row.payload) };
}

export async function liveMedia(tx: DbTx, scope: Scope, channelId: string, articleId: string, items: z.infer<typeof effectiveChannelContent>["media"]) {
  if (!items.length) return [];
  const eligible = new Set(await commerceMediaEligibility(tx, scope, articleId));
  const results = await Promise.all(items.map(async (item) => {
    if (!eligible.has(item.assignmentId)) return null;
    try {
      const current = await resolveChannelMediaRelease(tx, scope, channelId, item.releaseId);
      return current.id === item.versionId ? item : null;
    } catch (error) {
      if (error instanceof DomainError && error.status === 404) return null;
      throw error;
    }
  }));
  return results.filter((item) => item !== null);
}

export async function deliverContent(tx: DbTx, scope: Scope, channelId: string, articleId: string,
  options: { listingId?: string; locale?: string; includeMedia: boolean }) {
  const access = await contentEligibility(tx, scope, channelId, articleId, "authorized-connector");
  if (!access.eligible) throw commerceNotFound();
  const { listing, content } = await publishedContent(tx, scope, channelId, articleId, options.listingId);
  const selected = options.locale ? content.find(({ locale }) => locale === options.locale) : content[0];
  if (!selected) throw commerceNotFound();
  const media = await liveMedia(tx, scope, channelId, articleId, selected.media);
  const readiness = media.length === selected.media.length ? selected.readiness : {
    ...selected.readiness, ready: false, issues: [...selected.readiness.issues, { section: "media", code: "media_unavailable" }],
  };
  return approvedChannelContent.parse({
    ...selected, readiness, media: options.includeMedia ? media : [], listingId: listing.id,
    version: listing.contentVersion, revision: listing.contentDigest,
  });
}

export async function authorizeApprovedMedia(tx: DbTx, scope: Scope, channelId: string, articleId: string, releaseId: string, listingId?: string) {
  const access = await contentEligibility(tx, scope, channelId, articleId, "authorized-connector");
  if (!access.eligible) throw commerceNotFound();
  const { content } = await publishedContent(tx, scope, channelId, articleId, listingId);
  const item = content.flatMap(({ media }) => media).find((row) => row.releaseId === releaseId);
  if (!item || !(await liveMedia(tx, scope, channelId, articleId, [item])).length) throw commerceNotFound();
  return { assignmentId: item.assignmentId, versionId: item.versionId };
}
