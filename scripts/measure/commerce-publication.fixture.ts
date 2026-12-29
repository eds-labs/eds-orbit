import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { scoped } from "../../packages/db/src/index.ts";
import { contentField, effectiveChannelContent, taxonomy } from "../../packages/schemas/src/commerce-content.ts";
import type { Scope } from "../../packages/schemas/src/index.ts";
import { captureCommercePrice, priceDay } from "../../apps/api/src/modules/sales/contract.ts";
import { publishPriceList, publishPriceRule } from "../../apps/api/src/modules/sales/pricing-store.ts";
import { hash } from "../../apps/api/src/platform/shared.ts";
import { type Connector } from "../../apps/connector-simulator/src/connector.ts";
import { asObject } from "../../apps/connector-simulator/src/protocol.ts";

type Channel = { id: string; label: string; size: number; scope: Scope; expectedListings: string[]; expectedArticles: string[] };
const categories = Array.from({ length: 24 }, (_, index) => ({ id: `category-${index}`, name: `Category ${index}`, parentId: null }));
const attributes = Array.from({ length: 12 }, (_, index) => ({ id: `attribute-${index}`, name: `Attribute ${index}`, kind: "text" as const }));
const taxonomyRevision = "synthetic-publication-v1";

export async function createPublicationList(scope: Scope, label: string, listId: string) {
  await scoped(scope.workspaceId, scope.projectId, tx => publishPriceList(tx, scope, {
    validFrom: priceDay(), validUntil: null, archived: false, listId, requestId: randomUUID(), code: `BENCH-${label.toUpperCase()}`,
    name: label, currency: "EUR", standard: false, expectedVersion: null,
  }));
}

export async function provisionPublication(channel: Channel, listId: string) {
  const { scope } = channel;
  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId, channelId: channel.id };
  const audience = channel.label === "B2B" ? "B2B" : "B2C";
  const net = audience === "B2B" ? "70.00" : channel.label === "marketplace" ? "90.00" : "80.00";
  const tier = audience === "B2B" ? "60.00" : "70.00";
  const day = priceDay();
  const source = { channelId: channel.id, audience, currency: "EUR", listId, allowStandardPrice: false,
    destinationCountry: null, requireGross: false } as const;
  const dates = { validFrom: day, validUntil: null, archived: false };
  const { profile, accessRevision } = await scoped(scope.workspaceId, scope.projectId, async tx => {
    const profile = await tx.commercePriceProfile.create({ data: { ...where, ...source } });
    const row = await tx.commerceChannel.findUniqueOrThrow({ where: { id: channel.id }, select: { accessRevision: true } });
    await tx.commerceTaxonomyReport.create({ data: { ...where, id: randomUUID(), sourceSequence: 1, sourceRevision: taxonomyRevision,
      mode: "full", parts: 1, chunks: {}, status: "confirmed", taxonomy: taxonomy.parse({ categories, attributes }) } });
    return { profile, accessRevision: row.accessRevision };
  });
  const articleMaterials = new Map<string, { snapshot: object; content: ReturnType<typeof effectiveChannelContent.parse>[] }>();
  for (let offset = 0; offset < channel.expectedArticles.length; offset += 40) {
    await scoped(scope.workspaceId, scope.projectId, async tx => {
      for (const [index, articleId] of channel.expectedArticles.slice(offset, offset + 40).entries()) {
        await publishPriceRule(tx, scope, { ...dates, requestId: randomUUID(), ruleId: randomUUID(), expectedVersion: null,
          articleId, listId, scope: "list", unitCode: "piece", currency: "EUR", customerId: null, groupId: null, priority: 0,
          value: { kind: "price", net, campaign: false, combinable: false, convert: false, channelId: channel.id,
            tiers: [{ minimum: "5", net: tier }] } }, false);
        const basis = await captureCommercePrice(tx, scope, articleId, source, day);
        const category = categories[(offset + index) % categories.length]!.id;
        const content = ["en", "de"].map(locale => effectiveChannelContent.parse({
          articleId, variantGroupId: null, locale, fields: { name: `Article ${offset + index}`, productTitle: `${channel.label} ${locale} ${offset + index}` },
          sources: Object.fromEntries(contentField.options.map(field => [field, {
            source: field === "productTitle" ? "override" : field === "name" ? "standard" : "missing",
            locale: field === "productTitle" || field === "name" ? locale : null,
          }])), categories: { ids: [category], primaryId: category },
          attributes: [{ id: attributes[0]!.id, value: { kind: "text", text: channel.label } }], media: [], taxonomyRevision,
          readiness: { ready: true, required: true, issues: [], price: "not_evaluated", inventory: "not_evaluated" },
        }));
        articleMaterials.set(articleId, { snapshot: { schema: 1, channelAccessRevision: accessRevision, basis }, content });
      }
    });
  }
  const expected = new Map<string, { targetId: string; articleId: string; title: string; revision: string }>();
  for (let offset = 0; offset < channel.expectedListings.length; offset += 200) {
    const ids = channel.expectedListings.slice(offset, offset + 200);
    await scoped(scope.workspaceId, scope.projectId, async tx => {
      const listings = await tx.commerceListing.findMany({ where: { ...where, id: { in: ids } }, select: { id: true, articleId: true } });
      const approvals = listings.map(listing => {
        const { snapshot, content } = articleMaterials.get(listing.articleId)!;
        const digest = hash(content);
        expected.set(listing.id, { targetId: randomUUID(), articleId: listing.articleId, title: content[0]!.fields.productTitle!,
          revision: hash([digest, []]) });
        return { listing, digest, snapshot, content };
      });
      await tx.commercePriceRelease.createMany({ data: approvals.map(({ listing, snapshot }) => ({ ...where, listingId: listing.id,
        profileId: profile.id, profileRevision: profile.revision, version: 1, approvedBy: scope.userId,
        digest: hash([listing.id, profile.id, profile.revision, snapshot]), snapshot: JSON.parse(JSON.stringify(snapshot)) })) });
      await tx.commercePriceTarget.createMany({ data: listings.map(listing => ({ ...where, listingId: listing.id,
        profileId: profile.id, releaseVersion: 1, id: expected.get(listing.id)!.targetId })) });
      await tx.commerceContentApproval.createMany({ data: approvals.map(({ listing, digest, content }) => ({ ...where, listingId: listing.id,
        articleId: listing.articleId, digest, version: 1, approvedBy: scope.userId, payload: JSON.parse(JSON.stringify(content)) })) });
      await tx.$executeRaw`
        UPDATE "CommerceListing" l SET "contentVersion" = 1, "contentDigest" = approval.digest
        FROM "CommerceContentApproval" approval
        WHERE (l."workspaceId", l."projectId", l."channelId", l.id) =
          (approval."workspaceId", approval."projectId", approval."channelId", approval."listingId")
          AND l."workspaceId" = ${scope.workspaceId}::uuid AND l."projectId" = ${scope.projectId}::uuid
          AND l."channelId" = ${channel.id}::uuid AND l.id = ANY(${ids}::uuid[])
      `;
    });
  }
  return { expected, audience, net, tier, profileId: profile.id };
}

export async function verifyPublication(simulator: Connector, channel: Channel, publication: Awaited<ReturnType<typeof provisionPublication>>) {
  const { expected, audience, net, tier, profileId } = publication;
  const verifyExternalRows = (withdrawn: ReadonlySet<string>) => {
    const observedPrices = simulator.dump("price");
    expect(new Map(observedPrices.map(({ resource, value }) => {
      const item = asObject(value);
      expect(item.profileId).toBe(profileId);
      return [item.listingId, resource];
    }))).toEqual(new Map([...expected].filter(([id]) => !withdrawn.has(id)).map(([id, row]) => [id, `price:${row.targetId}`])));
    const observedContent = simulator.dump("content");
    expect(new Map(observedContent.filter(({ resource }) => resource.startsWith("content:")).map(({ resource, value }) =>
      [resource, asObject(value).revision]))).toEqual(new Map([...expected].filter(([id]) => !withdrawn.has(id)).map(([id, row]) =>
      [`content:${id}`, row.revision])));
    for (const [kind, definitions] of [["category", categories], ["attribute", attributes]] as const) {
      expect(observedContent.filter(({ resource }) => resource.startsWith(kind + ":")).map(({ value }) => asObject(value).externalId).sort())
        .toEqual(definitions.map(row => row.id).sort());
    }
  };
  verifyExternalRows(new Set());
  for (const listingId of [channel.expectedListings[0]!, channel.expectedListings.at(-1)!]) {
    const { articleId, title } = expected.get(listingId)!;
    const price = (quantity: string) => simulator.read("publication", `/listings/${listingId}/price?audience=${audience}&quantity=${quantity}`);
    expect(await price("1")).toMatchObject({ listingId, audience, unitNet: net });
    expect(await price("5")).toMatchObject({ listingId, audience, unitNet: tier });
    expect(await simulator.read("publication", `/articles/${articleId}/content?listingId=${listingId}&locale=en`))
      .toMatchObject({ listingId, fields: { productTitle: title }, taxonomyRevision });
  }
  const withdrawn = new Set(channel.expectedListings.slice(0, Math.min(120, Math.floor(channel.size / 2))));
  await scoped(channel.scope.workspaceId, channel.scope.projectId, tx => tx.commerceListing.updateMany({
    where: { channelId: channel.id, id: { in: [...withdrawn] } }, data: { status: "archived", desiredState: "unpublished", revision: { increment: 1 } },
  }));
  const started = performance.now();
  const deltas = [];
  for (const feed of ["price", "content"] as const) {
    const result = await simulator.sync(feed);
    expect(result.complete).toBe(true);
    expect(await simulator.reconcile(feed)).toEqual({ complete: true, pages: 0 });
    deltas.push({ feed, pages: result.pages });
  }
  verifyExternalRows(withdrawn);
  return { withdrawn: withdrawn.size, elapsedMs: performance.now() - started, deltas };
}
