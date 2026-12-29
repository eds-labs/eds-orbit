import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceCatalogArticle, commerceExternalReferences, commerceListingView,
  type commerceAssignmentBatch, type commerceListingCreate, type commerceListingEdit,
  type commercePublicationReport, type commerceReferenceLookup,
} from "../../../../../packages/schemas/src/commerce-catalog.ts";
import type { z } from "zod";
import { commerceCatalogReferences } from "../inventory/contract.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { channelContentEnabled } from "./content-feature.ts";
import { sealContent } from "./content-approval.ts";
import { readContentPolicy } from "./channel-content.ts";
import { commerceTenant } from "./contract.ts";
import { commerceConflict, commerceNotFound, readChannel } from "./records.ts";

type Batch = z.infer<typeof commerceAssignmentBatch>;
type Channel = Awaited<ReturnType<typeof readChannel>>;
export type Listing = Prisma.CommerceListingGetPayload<object>;
type Reader = Parameters<typeof commerceCatalogReferences>[4];
type ExternalReferences = z.infer<typeof commerceExternalReferences>;

function activeChannel(channel: Channel) {
  return [channel.status, channel.account.status, channel.account.installation.status].every((status) => status === "active");
}
export async function activeListingChannel(tx: DbTx, scope: Scope, channelId: string) {
  const channel = await readChannel(tx, scope, channelId);
  if (!activeChannel(channel)) throw commerceNotFound();
  return channel;
}

export async function assignArticles(tx: DbTx, scope: Scope, input: Batch) {
  const tenant = commerceTenant(scope);
  const channelIds = [...new Set(input.channels)];
  const subjects = [...new Map(input.subjects.map((subject) => [`${subject.kind}:${subject.id}`, subject])).values()];
  if (channelIds.length * subjects.length > 500) throw new DomainError("COMMERCE_ASSIGNMENT_BATCH_LIMIT", 422);
  const native = await commerceCatalogReferences(tx, scope,
    subjects.filter(({ kind }) => kind === "article").map(({ id }) => id),
    subjects.filter(({ kind }) => kind === "variant-group").map(({ id }) => id), "member");
  const articles = new Set(native.articles.map(({ id }) => id));
  const groups = new Set(native.groups.map(({ id }) => id));
  if (subjects.some(({ kind, id }) => !(kind === "article" ? articles : groups).has(id))) throw commerceNotFound();
  const channels = await tx.commerceChannel.findMany({
    where: { ...tenant, id: { in: channelIds } },
    include: { account: { include: { installation: true } }, sync: true },
  });
  if (channels.length !== channelIds.length || (input.status === "active" && channels.some((channel) => !activeChannel(channel))))
    throw commerceNotFound();
  const combinations = subjects.flatMap(({ id, kind }) => channelIds.map((channelId) => ({
    channelId, subjectKind: kind, subjectId: id,
  })));
  const old = await tx.commerceArticleAssignment.findMany({ where: { ...tenant, OR: combinations } });
  const retained = new Map(old.map((row) => [`${row.channelId}:${row.subjectKind}:${row.subjectId}`, row]));
  const create: Prisma.CommerceArticleAssignmentCreateManyInput[] = [];
  const update: string[] = [];
  for (const selection of combinations) {
    const row = retained.get(`${selection.channelId}:${selection.subjectKind}:${selection.subjectId}`);
    if (row && row.status !== input.status) update.push(row.id);
    // An inactive explicit variant is an override even when it has no prior direct row.
    if (!row && input.status !== "removed") create.push({ ...tenant, ...selection, status: input.status });
  }
  if (create.length) await tx.commerceArticleAssignment.createMany({ data: create });
  if (update.length) await tx.commerceArticleAssignment.updateMany({
    where: { ...tenant, id: { in: update } }, data: { status: input.status, revision: { increment: 1 } },
  });
  const changed = create.length + update.length;
  if (changed) await audit(tx, scope, "commerce.assignment.changed", channelIds[0]!, { channelIds, subjects, status: input.status, changed });
  return { changed };
}

export async function channelCatalog(tx: DbTx, scope: Scope, channel: Channel, reader: Reader, articleIds?: readonly string[]) {
  const tenant = commerceTenant(scope);
  const selected = articleIds ? await commerceCatalogReferences(tx, scope, articleIds, [], reader) : null;
  const assignments = await tx.commerceArticleAssignment.findMany({
    where: { ...tenant, channelId: channel.id, ...(articleIds && { OR: [
      { subjectKind: "article", subjectId: { in: [...articleIds] } },
      { subjectKind: "variant-group", subjectId: { in: selected?.groups.map(group => group.id) ?? [] } },
    ] }) },
  });
  const direct = new Map(assignments.filter(({ subjectKind }) => subjectKind === "article").map((row) => [row.subjectId, row]));
  const parents = new Map(assignments.filter(({ subjectKind, status }) => subjectKind === "variant-group" && status === "active")
    .map((row) => [row.subjectId, row]));
  const native = selected ?? await commerceCatalogReferences(tx, scope, [...direct.keys()], [...parents.keys()], reader);
  const articles = new Map<string, { view: z.infer<typeof commerceCatalogArticle>; version: string }>();
  if (activeChannel(channel)) {
    for (const article of native.articles) {
      const explicit = direct.get(article.id);
      const effective = explicit && explicit.status !== "removed" ? explicit : (article.variantGroupId ? parents.get(article.variantGroupId) : undefined);
      if (effective?.status !== "active" || !article.saleAllowed) continue;
      const view = commerceCatalogArticle.parse({ ...article, assignment: explicit === effective ? "direct" : "inherited" });
      articles.set(article.id, {
        view,
        version: hash([article.sourceRevision, article.groupRevision, effective.id, effective.revision, explicit?.revision, channel.accessRevision,
          channel.account.revision, channel.account.installation.revision]),
      });
    }
  }
  const listings = await tx.commerceListing.findMany({
    where: { ...tenant, channelId: channel.id, articleId: { in: [...articles.keys()] }, status: "active" },
    orderBy: { id: "asc" },
  });
  return { articles, listings };
}

function referencesOf(row: Listing): ExternalReferences {
  return commerceExternalReferences.parse({
    externalProductId: row.externalProductId, externalVariantId: row.externalVariantId,
    externalListingId: row.externalListingId, externalSku: row.externalSku, externalIdentifiers: row.externalIdentifiers,
  });
}
function listingTarget(row: Listing, articleVersion: string | undefined) {
  return row.status === "active" && articleVersion ? hash([row.id, row.intentRevision, (row.desiredState === "published" && row.contentDigest) || articleVersion]) : null;
}
export function listingView(row: Listing, articleVersion?: string, variantGroupId: string | null = null) {
  return commerceListingView.parse({
    ...row, variantGroupId, targetRevision: listingTarget(row, articleVersion), references: referencesOf(row),
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
  });
}
const emptyReferences: ExternalReferences = {
  externalProductId: null, externalVariantId: null, externalListingId: null, externalSku: null, externalIdentifiers: [],
};

export async function getListing(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.commerceListing.findFirst({ where: { ...commerceTenant(scope), id } });
  if (!row) throw commerceNotFound();
  return row;
}
export async function createListing(tx: DbTx, scope: Scope, input: z.infer<typeof commerceListingCreate>) {
  const channel = await activeListingChannel(tx, scope, input.channelId);
  const catalog = await channelCatalog(tx, scope, channel, "member", [input.articleId]);
  const article = catalog.articles.get(input.articleId);
  if (!article) throw commerceNotFound();
  const listing = await tx.commerceListing.create({
    data: { ...commerceTenant(scope), channelId: channel.id, articleId: input.articleId, ...emptyReferences, ...input.references },
  });
  await audit(tx, scope, "commerce.listing.created", listing.id, { channelId: channel.id, articleId: input.articleId });
  return listingView(listing, article.version, article.view.variantGroupId);
}
export async function editListing(tx: DbTx, scope: Scope, id: string, input: z.infer<typeof commerceListingEdit>) {
  const listing = await getListing(tx, scope, id);
  if (listing.revision !== input.expectedRevision) throw commerceConflict();
  if (listing.status === "archived") throw commerceNotFound();
  const channel = await readChannel(tx, scope, listing.channelId);
  const catalog = await channelCatalog(tx, scope, channel, "member", [listing.articleId]);
  const article = catalog.articles.get(listing.articleId);
  if ((input.status === "active" || input.desiredState === "published") && !article) throw commerceNotFound();
  const status = input.status ?? listing.status;
  const desiredState = status === "active" ? input.desiredState ?? listing.desiredState : "unpublished";
  if (input.approveContent && !channelContentEnabled()) throw commerceNotFound();
  const approving = channelContentEnabled() && desiredState === "published" && (input.approveContent ||
    (listing.desiredState !== "published" && (await readContentPolicy(tx, scope, channel.id)).enabled));
  if (input.approveContent && desiredState !== "published") throw new DomainError("COMMERCE_CONTENT_APPROVAL_REQUIRES_PUBLICATION", 422);
  const approval = approving ? await sealContent(tx, scope, listing) : undefined;
  const updated = await tx.commerceListing.update({
    where: { ...commerceTenant(scope), id },
    data: { ...input.references, ...approval, status, desiredState, revision: { increment: 1 }, intentRevision: { increment: 1 } },
  });
  const referencesChanged = Object.entries(input.references ?? {}).some(([field, value]) =>
    hash(listing[field as keyof Listing]) !== hash(value));
  if (status !== "active" || desiredState !== "published" || referencesChanged) {
    await tx.commercePriceTarget.updateMany({
      where: { ...commerceTenant(scope), channelId: listing.channelId, listingId: listing.id, withdrawn: false },
      data: { withdrawn: true, nextChangeOn: null, effectiveRevision: null },
    });
  }
  await audit(tx, scope, "commerce.listing.updated", id, { status, desiredState, revision: updated.revision });
  return listingView(updated, article?.version, article?.view.variantGroupId);
}

export async function reportPublication(
  tx: DbTx, principal: ApiPrincipal, listing: Listing, article: { version: string; view: { variantGroupId: string | null } },
  input: z.infer<typeof commercePublicationReport>,
) {
  const tenant = commerceTenant(principal);
  const where = {
    ...tenant, installationId: principal.commerceInstallationId!, channelId: listing.channelId,
    kind: "listing-publication", requestRef: hash([listing.channelId, listing.id, input.eventRef]),
  };
  const payloadHash = hash(input);
  const old = await tx.commerceInboxReceipt.findFirst({ where });
  if (old) {
    if (old.payloadHash !== payloadHash) throw commerceConflict();
    return commerceListingView.parse(old.result);
  }
  const target = listingTarget(listing, article.version);
  if (!target || target !== input.expectedTargetRevision || BigInt(input.sequence) <= listing.externalSequence) throw commerceConflict();
  const updated = await tx.commerceListing.update({
    where: { ...tenant, id: listing.id },
    data: {
      ...input.references, observedState: input.observedState, externalSequence: BigInt(input.sequence),
      sourceRevision: input.sourceRevision, observedFor: target, errorCode: input.errorCode,
      lastSyncAt: new Date(), revision: { increment: 1 },
    },
  });
  const result = listingView(updated, article.version, article.view.variantGroupId);
  await tx.commerceInboxReceipt.create({ data: { ...where, payloadHash, keyId: principal.keyId, state: "applied", result } });
  await audit(tx, principal.scope, "commerce.listing.publication_reported", listing.id, {
    channelId: listing.channelId, revision: updated.revision, observedState: input.observedState,
  });
  return result;
}

/** All supplied references must agree. Shared product IDs and SKUs may be ambiguous. */
export function resolveListing(listings: Listing[], input: z.infer<typeof commerceReferenceLookup>) {
  const { externalIdentifiers, ...identities } = input;
  const matches = listings.filter((listing) => {
    const references = referencesOf(listing);
    return Object.entries(identities).every(([key, value]) => value == null || references[key as "externalSku"] === value)
      && (externalIdentifiers?.every(({ kind, value }) =>
        references.externalIdentifiers.some((candidate) => candidate.kind === kind && candidate.value === value),
      ) ?? true);
  });
  if (matches.length > 1) throw new DomainError("COMMERCE_EXTERNAL_REFERENCE_AMBIGUOUS", 409);
  return matches[0];
}

export async function subjectChannels(tx: DbTx, scope: Scope, kind: Batch["subjects"][number]["kind"], subjectId: string) {
  const tenant = commerceTenant(scope);
  const native = await commerceCatalogReferences(tx, scope,
    kind === "article" ? [subjectId] : [], kind === "variant-group" ? [subjectId] : [], "member");
  const article = native.articles.find(({ id }) => kind === "article" && id === subjectId);
  const group = native.groups.find(({ id }) => kind === "variant-group" && id === subjectId);
  if (!article && !group) throw commerceNotFound();
  const [assignments, listings] = await Promise.all([
    tx.commerceArticleAssignment.findMany({
      where: { ...tenant, OR: [
        { subjectKind: kind, subjectId },
        ...(article?.variantGroupId ? [{ subjectKind: "variant-group", subjectId: article.variantGroupId, status: "active" }] : []),
      ], status: { not: "removed" } },
      include: { channel: { include: { account: { include: { installation: true } }, sync: true } } },
      orderBy: { channelId: "asc" },
    }),
    kind === "article" ? tx.commerceListing.findMany({ where: { ...tenant, articleId: subjectId }, orderBy: { id: "asc" } }) : [],
  ]);
  const direct = new Set(assignments.filter(({ subjectKind }) => subjectKind === kind).map(({ channelId }) => channelId));
  return {
    items: assignments.filter((row) => row.subjectKind === kind || !direct.has(row.channelId)).map((row) => ({
      channelId: row.channelId, channelName: row.channel.name, kind: row.channel.kind,
      status: row.status, channelActive: activeChannel(row.channel), inherited: row.subjectKind !== kind,
      eligible: activeChannel(row.channel) && row.status === "active" && (article?.saleAllowed ?? group?.active ?? false),
    })),
    listings: listings.map((row) => listingView(row, undefined, article?.variantGroupId)),
  };
}
