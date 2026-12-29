import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  CommercePriceProfileInput, CommercePriceSelection, CommerceReleasedPrice, commercePriceApproval,
} from "../../../../../packages/schemas/src/commerce-pricing.ts";
import type { z } from "zod";
import { COMMERCE_PRICING_READ, requireApiScope, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { commercePricingArticles, salesPricingArticles } from "../inventory/contract.ts";
import {
  captureCommercePrice, catalogueTax, commerceSalesPriceListAt, priceArticleIdentity, priceDay, priceSegment,
  quoteReleasedPrice, type CommercePriceSnapshot, type CommercePriceSource,
} from "../sales/contract.ts";
import { getListing, type Listing } from "./catalog.ts";
import { channelWhere, contentEligibility, readContentPolicy } from "./channel-content.ts";
import { requireCommerceChannel } from "./contract.ts";
import { commerceConflict, commerceNotFound, readChannel } from "./records.ts";
import { commerceScopes } from "./scopes.ts";

export const channelPricingEnabled = () => loadConfig().ORBIT_COMMERCE_CHANNEL_PRICING === "true";
function requireChannelPricing() {
  if (!channelPricingEnabled()) throw commerceNotFound();
}
const blocked = () => new DomainError("COMMERCE_PRICE_UNAVAILABLE", 409);
type Profile = Awaited<ReturnType<DbTx["commercePriceProfile"]["findFirstOrThrow"]>>;
type Target = Awaited<ReturnType<DbTx["commercePriceTarget"]["findFirstOrThrow"]>>;
type Release = Awaited<ReturnType<DbTx["commercePriceRelease"]["findFirstOrThrow"]>>;
type Pin = { schema: 1; channelAccessRevision: number; basis: CommercePriceSnapshot };

function sourceFor(profile: Profile): CommercePriceSource {
  return {
    channelId: profile.channelId, audience: profile.audience as CommercePriceSource["audience"],
    currency: profile.currency as CommercePriceSource["currency"], listId: profile.listId,
    allowStandardPrice: profile.allowStandardPrice, destinationCountry: profile.destinationCountry,
    requireGross: profile.requireGross,
  };
}

function readPin(release: Release): Pin {
  const pin = release.snapshot as unknown as Pin;
  if (pin?.schema !== 1) throw commerceNotFound();
  return pin;
}

export function priceReleaseNextChange(release: Release, on: string) {
  return priceSegment(readPin(release).basis, on)?.nextChangeOn ?? null;
}

function identity(scope: Scope, listing: Listing, profileId: string) {
  return { ...channelWhere(scope, listing.channelId), listingId: listing.id, profileId };
}

export async function savePriceProfile(tx: DbTx, scope: Scope, channelId: string, input: CommercePriceProfileInput) {
  requireChannelPricing();
  const channel = await readChannel(tx, scope, channelId);
  if (channel.status === "archived") throw commerceNotFound();
  const { expectedRevision, ...fields } = input;
  if (fields.listId) {
    const list = await commerceSalesPriceListAt(tx, scope, fields.listId);
    if (!list || list.currency !== fields.currency || list.archived) throw commerceNotFound();
  }
  const key = { ...channelWhere(scope, channelId), audience: fields.audience, currency: fields.currency };
  const existing = await tx.commercePriceProfile.findFirst({ where: key });
  if ((existing?.revision ?? null) !== expectedRevision) throw commerceConflict();
  if (existing && Object.entries(fields).every(([key, value]) => existing[key as keyof Profile] === value)) return existing;

  const profile = existing ? await tx.commercePriceProfile.update({
    where: { ...key, id: existing.id, revision: existing.revision },
    data: { ...fields, revision: { increment: 1 } },
  }) : await tx.commercePriceProfile.create({ data: { ...key, ...fields } });
  await audit(tx, scope, "commerce.pricing.profile_saved", profile.id, { channelId, revision: profile.revision });
  return profile;
}

export type PriceEvaluationCache = ReturnType<typeof priceEvaluationCache>;

/** Request-local, used for one project, channel, principal and business day. */
export function priceEvaluationCache() {
  return {
    eligibility: new Map<string, ReturnType<typeof contentEligibility>>(),
    policy: new Map<string, ReturnType<typeof readContentPolicy>>(),
    articles: new Map<string, ReturnType<typeof salesPricingArticles>>(),
    lists: new Map<string, ReturnType<typeof commerceSalesPriceListAt>>(),
    taxes: new Map<string, ReturnType<typeof catalogueTax>>(),
  };
}

const priceCacheLimit = 1024;

function evaluate<T>(cache: Map<string, Promise<T>> | undefined, key: string, load: () => Promise<T>) {
  const known = cache?.get(key);
  if (known) return known;
  const value = load();
  if (cache && cache.size >= priceCacheLimit) cache.delete(cache.keys().next().value!);
  cache?.set(key, value);
  return value;
}

export async function listingCanDeliverPrice(tx: DbTx, scope: Scope, listing: Listing, member = false, cache?: PriceEvaluationCache) {
  if (listing.status !== "active" || listing.desiredState !== "published") return null;
  try {
    const [context, policy] = await Promise.all([
      evaluate(cache?.eligibility, listing.articleId, () => contentEligibility(tx, scope, listing.channelId, listing.articleId, member ? "member" : "authorized-connector")),
      evaluate(cache?.policy, listing.channelId, () => readContentPolicy(tx, scope, listing.channelId)),
    ]);
    if (!context.eligible || (policy.enabled && !listing.contentVersion)) return null;
    return context;
  } catch (error) {
    if (error instanceof DomainError && error.status === 404) return null;
    throw error;
  }
}

async function preparePrice(tx: DbTx, scope: Scope, listingId: string, profileId: string, on: string) {
  requireChannelPricing();
  const listing = await getListing(tx, scope, listingId);
  const [context, profile, target] = await Promise.all([
    listingCanDeliverPrice(tx, scope, listing, true),
    tx.commercePriceProfile.findFirst({ where: { ...channelWhere(scope, listing.channelId), id: profileId, enabled: true } }),
    tx.commercePriceTarget.findFirst({ where: identity(scope, listing, profileId), include: { release: true } }),
  ]);
  if (!context || !profile) throw commerceNotFound();
  const basis = await captureCommercePrice(tx, scope, listing.articleId, sourceFor(profile), on);
  const pin: Pin = { schema: 1, channelAccessRevision: context.channel.accessRevision, basis };
  return { listing, profile, target, pin, digest: hash([listing.id, profile.id, profile.revision, pin]) };
}

function memberQuote(result: ReturnType<typeof quoteReleasedPrice>) {
  if (result.status !== "resolved") return { status: result.status, reason: result.reason };
  return {
    status: result.status, unitNet: result.unitNet, unitGross: result.unitGross, currency: result.snapshot.currency,
    unit: result.snapshot.unit.code, quantity: result.snapshot.quantity, source: {
      kind: result.fallback ? "standard" : "list",
      rule: result.snapshot.rule, list: result.snapshot.list,
      channelId: "channelId" in result.snapshot ? result.snapshot.channelId : null,
    },
    validity: result.validity, nextChangeOn: result.nextChangeOn,
  };
}

export async function previewPrice(tx: DbTx, scope: Scope, listingId: string, profileId: string,
  selection: Pick<CommercePriceSelection, "quantity" | "unit">, on = priceDay(), displayOn = on) {
  const data = await preparePrice(tx, scope, listingId, profileId, on);
  const current = data.target && !data.target.withdrawn && data.target.release.profileRevision === data.profile.revision
    && readPin(data.target.release).channelAccessRevision === data.pin.channelAccessRevision
    && readPin(data.target.release).basis.variantIdentity === data.pin.basis.variantIdentity ? data.target : null;
  return {
    profileRevision: data.profile.revision, releaseVersion: data.target?.releaseVersion ?? null,
    digest: data.digest, draft: memberQuote(quoteReleasedPrice(data.pin.basis, displayOn, selection)),
    approved: current && {
      releaseId: current.release.id, version: current.releaseVersion, approvedAt: current.release.approvedAt.toISOString(),
      quote: memberQuote(quoteReleasedPrice(readPin(current.release).basis, displayOn, selection, {
        currentTax: priceSegment(data.pin.basis, displayOn)?.tax ?? null,
      })),
    },
    priceRevision: current?.effectiveRevision ?? null, syncedRevision: data.target?.syncedRevision ?? null,
    lastSyncedAt: data.target?.lastSyncedAt?.toISOString() ?? null,
    lastReportedAt: data.target?.lastReportedAt?.toISOString() ?? null,
    observedPrice: data.target?.reportedPrice ?? null,
  };
}

export async function approvePrice(tx: DbTx, scope: Scope, listingId: string, input: z.infer<typeof commercePriceApproval>, on = priceDay()) {
  const { profile, listing, target, pin, digest } = await preparePrice(tx, scope, listingId, input.profileId, on);
  if (input.digest !== digest || input.expectedProfileRevision !== profile.revision ||
      input.expectedReleaseVersion !== (target?.releaseVersion ?? null)) throw commerceConflict();
  const first = quoteReleasedPrice(pin.basis, on, { quantity: "1" });
  if (first.status !== "resolved" && !(first.status === "unresolved" &&
      pin.basis.segments.slice(1).some(({ day }) =>
        quoteReleasedPrice(pin.basis, day, { quantity: "1" }).status === "resolved"))) throw blocked();
  const key = identity(scope, listing, profile.id);
  const version = (target?.releaseVersion ?? 0) + 1;
  const release = await tx.commercePriceRelease.create({
    data: { ...key, profileRevision: profile.revision, version, digest,
      snapshot: JSON.parse(JSON.stringify(pin)) as Prisma.InputJsonObject, approvedBy: scope.userId },
  });
  const next = priceSegment(pin.basis, on)?.nextChangeOn;
  const nextChangeOn = next ? new Date(next) : null;
  const updated = target ? await tx.commercePriceTarget.update({
    where: { ...key, id: target.id, releaseVersion: target.releaseVersion },
    data: { releaseVersion: version, withdrawn: false, nextChangeOn },
  }) : await tx.commercePriceTarget.create({ data: { ...key, releaseVersion: version, nextChangeOn } });
  await audit(tx, scope, "commerce.pricing.approved", listingId, { profileId: profile.id, releaseId: release.id, version });
  return { listingId, channelId: listing.channelId, targetId: updated.id, releaseId: release.id, version };
}

export async function withdrawPrice(tx: DbTx, scope: Scope, listingId: string, profileId: string, expectedVersion: number) {
  requireChannelPricing();
  const listing = await getListing(tx, scope, listingId);
  const key = identity(scope, listing, profileId);
  const target = await tx.commercePriceTarget.findFirst({ where: key });
  if (!target || target.releaseVersion !== expectedVersion) throw commerceConflict();
  if (!target.withdrawn) {
    await tx.commercePriceTarget.update({ where: { ...key, id: target.id }, data: { withdrawn: true, nextChangeOn: null } });
    await audit(tx, scope, "commerce.pricing.withdrawn", listingId, { profileId, version: expectedVersion });
  }
  return { id: target.id, channelId: listing.channelId };
}

export async function authorizePriceChannel(
  tx: DbTx, principal: ApiPrincipal, channelId: string, lifecycle: "active" | "withdrawal" = "active",
) {
  requireChannelPricing();
  await assertModuleEnabled(tx, principal.scope, "sales");
  await assertModuleEnabled(tx, principal.scope, "inventory");
  for (const scope of [commerceScopes.channelRead, commerceScopes.catalogRead, commerceScopes.listingRead, COMMERCE_PRICING_READ])
    requireApiScope(principal, scope);
  const access = await requireCommerceChannel(tx, principal, channelId, "pricing.read", lifecycle);
  if (!["channel.read", "catalog.read", "listing.read"].every((capability) => access.effective.includes(capability)))
    throw commerceNotFound();
  const grant = access.channel.grants[0]!;
  if (!grant.allowStandardPrice && !grant.salesPriceListIds.length) throw commerceNotFound();
  const profileScopes = await tx.commercePriceProfile.findMany({
    where: channelWhere(principal.scope, channelId),
    select: { id: true, listId: true, allowStandardPrice: true }, orderBy: { id: "asc" },
  });
  const priceExposure = hash([profileScopes, [...grant.salesPriceListIds].sort(), grant.allowStandardPrice, grant.revision]);
  return { ...access, grant, priceExposure, principal };
}
export type PriceAccess = Awaited<ReturnType<typeof authorizePriceChannel>>;

export function profileAllowed(profile: Pick<Profile, "listId" | "allowStandardPrice">, access: PriceAccess) {
  return profile.listId ? access.grant.salesPriceListIds.includes(profile.listId) : access.grant.allowStandardPrice;
}

export async function livePriceTarget(
  tx: DbTx, scope: Scope, target: Target, profile: Profile, release: Release, listing: Listing, on: string, access?: PriceAccess, principal = access?.principal, cache?: PriceEvaluationCache,
) {
  if (target.withdrawn || !profile.enabled || release.profileRevision !== profile.revision) return null;
  if (access && !profileAllowed(profile, access)) return null;
  const context = await listingCanDeliverPrice(tx, scope, listing, false, cache);
  if (!context) return null;
  const { basis, channelAccessRevision } = readPin(release);
  if (channelAccessRevision !== context.channel.accessRevision || basis.article.id !== listing.articleId
      || (context.article.variantGroupId ?? null) !== (basis.article.variantGroup?.id ?? null)) return null;
  const [article] = await evaluate(cache?.articles, listing.articleId, () => principal
    ? commercePricingArticles(tx, principal, [listing.articleId])
    : salesPricingArticles(tx, scope, [{ articleId: listing.articleId }]));
  const listAt = (listId: string) => evaluate(cache?.lists, listId, () => commerceSalesPriceListAt(tx, scope, listId, on));
  if (!article || priceArticleIdentity(article) !== basis.variantIdentity) return null;
  if (profile.listId && !(await listAt(profile.listId))) return null;
  const segment = priceSegment(basis, on);
  if (!segment) return null;
  const taxKey = JSON.stringify([basis.article.taxClassId, basis.source.destinationCountry, basis.source.audience]);
  const tax = await evaluate(cache?.taxes, taxKey, () => catalogueTax(tx, scope, basis.article.taxClassId, basis.source, on));
  const standardLive = basis.standardListId === null || Boolean(await listAt(basis.standardListId));
  const allowFallback = standardLive && (!access || access.grant.allowStandardPrice);
  const pinnedBasis = allowFallback ? basis : { ...basis, source: { ...basis.source, allowStandardPrice: false } };
  return {
    basis: pinnedBasis, tax, segment,
    revision: hash([release.id, segment.day, tax, standardLive]),
  };
}

export async function readPriceForSelection(
  tx: DbTx, principal: ApiPrincipal, access: PriceAccess, selection: CommercePriceSelection,
  resource: { listingId?: string; articleId?: string; profileId?: string }, on = priceDay(),
): Promise<CommerceReleasedPrice> {
  const tenant = channelWhere(principal.scope, access.channel.id);
  const listings = await tx.commerceListing.findMany({
    where: { ...tenant, id: resource.listingId, articleId: resource.articleId, status: "active", desiredState: "published" },
    take: 2,
  });
  if (listings.length !== 1) throw commerceNotFound();
  const listing = listings[0]!;
  const profiles = await tx.commercePriceProfile.findMany({
    where: { ...tenant, enabled: true, id: resource.profileId, audience: selection.audience, currency: selection.currency,
      ...(selection.listId && { OR: [{ listId: selection.listId }, ...(access.grant.allowStandardPrice ? [{ listId: null }] : [])] }),
    },
    orderBy: { id: "asc" }, take: 50,
  });
  const authorized = profiles.filter((profile) => profileAllowed(profile, access));
  const exact = selection.listId ? authorized.filter(({ listId }) => listId === selection.listId) : [];
  const candidates = exact.length ? exact : authorized;
  if (candidates.length !== 1) throw commerceNotFound();
  const profile = candidates[0]!;
  const target = await tx.commercePriceTarget.findFirst({
    where: identity(principal.scope, listing, profile.id), include: { release: true },
  });
  if (!target) throw commerceNotFound();
  const current = await livePriceTarget(tx, principal.scope, target, profile, target.release, listing, on, access);
  if (!current) throw commerceNotFound();
  const explicitStandard = selection.listId && !profile.listId;
  if (explicitStandard && selection.listId !== current.basis.standardListId) throw commerceNotFound();
  const basis = explicitStandard ? { ...current.basis,
    source: { ...current.basis.source, listId: selection.listId!, allowStandardPrice: false },
  } : current.basis;
  const amount = quoteReleasedPrice(basis, on, selection, { explicitList: Boolean(selection.listId), currentTax: current.tax });
  if (amount.status !== "resolved") throw blocked();
  return {
    listingId: listing.id, articleId: listing.articleId, profileId: profile.id, audience: current.basis.source.audience,
    currency: current.basis.source.currency, releaseId: target.release.id, version: target.release.version, priceRevision: current.revision,
    quantity: amount.snapshot.quantity, unit: amount.snapshot.unit.code, unitNet: amount.unitNet,
    unitGross: amount.unitGross, grossStatus: amount.tax ? "resolved" : "checkout_required",
    taxCountry: amount.tax?.country ?? null, taxBasisPoints: amount.tax?.basisPoints ?? null,
    validity: amount.validity, nextChangeOn: amount.nextChangeOn,
  };
}


/** Capture the published channel evidence valid on the source order date. */
export async function orderChannelPrice(tx: DbTx, scope: Scope, listing: Listing, orderedAt: string, selection: CommercePriceSelection) {
  if (!channelPricingEnabled()) return null;
  const profile = await tx.commercePriceProfile.findFirst({ where: {
    ...channelWhere(scope, listing.channelId), enabled: true, audience: selection.audience, currency: selection.currency,
  } });
  if (!profile) return null;
  const target = await tx.commercePriceTarget.findFirst({
    where: identity(scope, listing, profile.id), include: { release: true },
  });
  if (!target || target.release.approvedAt.getTime() > Date.parse(orderedAt)) return null;
  const day = new Date(orderedAt).toISOString().slice(0, 10);
  const active = await livePriceTarget(tx, scope, target, profile, target.release, listing, day);
  if (!active) return null;
  const quote = quoteReleasedPrice(active.basis, day, selection, { currentTax: active.tax });
  return quote.status === "resolved" ? {
    releaseId: target.release.id, revision: active.revision, unitNet: quote.unitNet,
  } : null;
}

export async function effectivePriceForMember(tx: DbTx, scope: Scope, target: Target, profile: Profile, release: Release, listing: Listing, day = priceDay()) {
  const active = await livePriceTarget(tx, scope, target, profile, release, listing, day);
  return active ? memberQuote(quoteReleasedPrice(active.basis, day, { quantity: "1" }, { currentTax: active.tax })) : null;
}
