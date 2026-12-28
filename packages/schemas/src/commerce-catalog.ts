import { z } from "zod";
import { commerceExternalId, commerceState } from "./commerce.ts";

const id = z.uuid().toLowerCase();
const revision = z.int().positive().max(2_147_483_647);
const targetRevision = z.string().regex(/^[0-9a-f]{64}$/u);
const ref = z.string().trim().min(1).max(160).regex(/^[^\x00-\x1F\x7F]+$/u);

export const commerceSubjectKind = z.enum(["article", "variant-group"]);
export const commerceAssignmentStatus = z.enum(["active", "inactive", "removed"]);
export const commerceAssignmentBatch = z.strictObject({
  subjects: z.array(z.strictObject({ kind: commerceSubjectKind, id })).min(1).max(100),
  channels: z.array(id).min(1).max(20),
  status: commerceAssignmentStatus,
});

const identifierKind = z.string().regex(/^[a-z][a-z0-9_.-]{0,59}$/u);
const identifiers = z.array(z.strictObject({ kind: identifierKind, value: commerceExternalId })).max(32)
  .refine((value) => new Set(value.map(({ kind, value }) => JSON.stringify([kind, value]))).size === value.length);
export const commerceExternalReferences = z.strictObject({
  externalProductId: commerceExternalId.nullable(),
  externalVariantId: commerceExternalId.nullable(),
  externalListingId: commerceExternalId.nullable(),
  externalSku: commerceExternalId.nullable(),
  externalIdentifiers: identifiers,
});
export const commerceReferencesInput = commerceExternalReferences.partial();
export const commerceReferenceLookup = commerceReferencesInput.refine((value) =>
  Boolean(value.externalProductId || value.externalVariantId || value.externalListingId ||
    value.externalSku || value.externalIdentifiers?.length));

export const commerceDesiredPublication = z.enum(["unpublished", "published"]);
export const commerceObservedPublication = z.enum(["unknown", "pending", "unpublished", "published", "error"]);
export const commerceListingCreate = z.strictObject({
  articleId: id, channelId: id, references: commerceReferencesInput.optional(),
});
export const commerceListingEdit = z.strictObject({
  expectedRevision: revision, status: commerceState.optional(),
  approveContent: z.boolean().optional(),
  desiredState: commerceDesiredPublication.optional(), references: commerceReferencesInput.optional(),
});
export const commercePublicationReport = z.strictObject({
  eventRef: ref, expectedTargetRevision: targetRevision, sequence: z.int().positive(),
  sourceRevision: ref, observedState: commerceObservedPublication.exclude(["unknown"]),
  errorCode: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/u).nullable().default(null),
  references: commerceReferencesInput.optional(),
}).refine((value) => (value.observedState === "error") === Boolean(value.errorCode));

export const commerceCatalogArticle = z.object({
  id, sku: z.string(), name: z.string(), baseUnitCode: z.string().nullable(), articleType: z.string(),
  lifecycle: z.string(), sourceRevision: revision, variantGroupId: id.nullable(),
  assignment: z.enum(["direct", "inherited"]),
});
export const commerceListingView = z.object({
  id, articleId: id, channelId: id, variantGroupId: id.nullable(), status: commerceState,
  desiredState: commerceDesiredPublication, observedState: commerceObservedPublication,
  revision, targetRevision: targetRevision.nullable(), sourceRevision: ref.nullable(),
  observedFor: targetRevision.nullable(), lastSyncAt: z.iso.datetime().nullable(), errorCode: z.string().nullable(),
  references: commerceExternalReferences,
});
export const commerceCatalogItem = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("article"), resourceId: id, data: commerceCatalogArticle }),
  z.object({ kind: z.literal("listing"), resourceId: id, data: commerceListingView }),
]);

export const catalogStream = z.literal("article-listing");
export const commerceCatalogSnapshot = z.strictObject({ stream: catalogStream, schemaRevision: z.literal(1) });
export const commerceCatalogCheckpoint = z.strictObject({ stream: catalogStream, appliedCursor: id, checkpointRef: ref });
export const commerceCatalogReconciliation = z.strictObject({ stream: catalogStream, appliedCursor: id.optional(), reconciliationRef: ref });
export const commerceCatalogDelta = z.object({
  items: z.array(z.object({
    eventId: id, revision, resourceId: id, kind: z.enum(["article", "listing"]),
    operation: z.enum(["upsert", "tombstone"]), payload: commerceCatalogItem.optional(),
  })),
  highWatermark: id, nextCursor: id.nullable(),
});
