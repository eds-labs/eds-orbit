import { z } from "zod";

export const commerceState = z.enum(["active", "inactive", "archived"]);
export const commerceChannelKind = z.enum(["shop", "marketplace"]);

// Capability IDs describe protocol operations. Unsupported entries are kept
// as declarations and never imply authority or availability.
export const commerceDomains = [
  "catalog", "listing", "articles", "variants", "categories", "attributes", "media", "listings", "taxonomy",
  "pricing", "availability", "reservations", "orders", "customers",
  "shipping_methods", "shipments", "tracking", "payment_methods", "payments", "cancellations", "returns",
] as const;
const capability = z.string().max(80).regex(/^(?:[a-z][a-z0-9_]*\.(?:read|report|write)|stock\.(?:consume|publication\.report|reconcile))$/u);
export const commerceCapabilities = z.array(capability).max(64);

const id = z.uuid().toLowerCase();
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1F\x7F]+$/u);
const label = text(120);
const slug = z.string().min(1).max(60).regex(/^[a-z][a-z0-9_-]*$/u);
const revision = z.int().positive();
const at = z.iso.datetime({ offset: true });
const sequence = z.int().positive();
export const commerceExternalId = text(200);
export const commerceLocale = z.string().max(35).regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/u);
export const commerceCurrency = z.string().regex(/^[A-Z]{3}$/u);

export const commerceInstallationInput = z.strictObject({
  name: label, description: z.string().trim().max(1000).optional(), connectorType: slug,
});
export const commerceInstallationEdit = z.strictObject({
  name: label, description: z.string().trim().max(1000).nullable(), expectedRevision: revision,
});
export const commerceAccountIdentity = z.strictObject({
  platformType: slug, providerNamespace: commerceExternalId, externalAccountId: commerceExternalId,
});
export const commerceAccountInput = commerceAccountIdentity.extend({
  installationId: id, name: label,
});
export const commerceChannelInput = z.strictObject({
  accountId: id, externalChannelId: commerceExternalId, name: label,
  kind: commerceChannelKind, locale: commerceLocale, currency: commerceCurrency,
  capabilities: commerceCapabilities.default([]),
});
export const commerceAccountEdit = z.strictObject({ name: label, expectedRevision: revision });
export const commerceChannelEdit = commerceAccountEdit.extend({
  locale: commerceLocale, currency: commerceCurrency,
});
export const commerceTransition = z.strictObject({ status: commerceState, expectedRevision: revision });
export const commerceProposalDecision = z.strictObject({
  decision: z.enum(["accept", "reject"]), expectedRevision: revision,
});

export const commerceKeyIssue = z.strictObject({
  name: text(80),
  expectedRevision: revision,
  scopes: z.array(text(80)).min(1).max(20),
  expiresInDays: z.int().min(1).max(730).default(365),
  confirmWrite: z.boolean().default(false),
  grants: z.array(z.strictObject({
    channelId: id,
    capabilities: commerceCapabilities,
    salesPriceListIds: z.array(id).max(20).optional(),
    allowStandardPrice: z.boolean().optional(),
  })).max(20).default([]),
  replacesKeyId: id.optional(),
  overlapHours: z.int().min(0).max(24).default(0),
});

export const commerceCapabilityReport = z.strictObject({
  protocolVersion: z.literal("v1"),
  connectorVersion: text(80),
  expectedRevision: revision,
  capabilities: commerceCapabilities,
});

export const commerceDiscoveryItem = z.discriminatedUnion("kind", [
  commerceAccountIdentity.extend({ kind: z.literal("account"), name: label }),
  commerceAccountIdentity.extend({
    kind: z.enum(["shop", "marketplace"]), externalChannelId: commerceExternalId,
    name: label, locale: commerceLocale, currency: commerceCurrency,
    capabilities: commerceCapabilities.default([]),
  }),
]);
export const commerceDiscoveryReport = z.strictObject({
  reportId: text(160), sourceRevision: text(160), sequence, observedAt: at,
  items: z.array(commerceDiscoveryItem).min(1).max(100),
});

export const commerceSyncStream = z.literal("channel-profile");
export const commerceSnapshotRequest = z.strictObject({ stream: commerceSyncStream, schemaRevision: z.literal(1) });
export const commerceCheckpoint = z.strictObject({
  stream: commerceSyncStream, appliedCursor: id, checkpointRef: text(160),
});
export const commerceReconciliationRequest = z.strictObject({
  stream: commerceSyncStream, reconciliationRef: text(160), appliedCursor: id.optional(),
});

export const commerceSyncFailure = z.strictObject({
  stream: commerceSyncStream, eventRef: text(160), expectedRevision: revision,
  errorCode: z.enum(["CONNECTOR_UNAVAILABLE", "APPLY_FAILED", "RECONCILIATION_REQUIRED"]),
  retryAfterSeconds: z.int().min(1).max(86_400).optional(),
});

export const commerceInstallationView = z.object({
  id, name: label, description: z.string().nullable(), connectorType: slug,
  connectorVersion: z.string().nullable(), apiVersion: z.literal("v1"),
  capabilities: commerceCapabilities, effectiveCapabilities: commerceCapabilities, status: commerceState,
  revision, lastSeenAt: at.nullable(),
});
export const commerceSyncSummary = z.object({
  appliedRevision: z.int().min(0), lastAttemptAt: at.nullable(), lastSuccessAt: at.nullable(),
  errorCode: z.string().nullable(), nextRetryAt: at.nullable(),
});
export const commerceChannelView = z.object({
  id, accountRef: id, externalChannelId: commerceExternalId, name: label,
  kind: commerceChannelKind, locale: commerceLocale, currency: commerceCurrency,
  status: commerceState, revision, effectiveCapabilities: commerceCapabilities,
  sync: commerceSyncSummary.nullable(),
});
export const commerceReceiptView = z.object({
  id, state: z.enum(["accepted", "applied", "rejected"]), revision,
  acceptedAt: at, reasonCodes: z.array(z.string()),
});
export const commerceReconciliationView = commerceReceiptView.extend({
  stream: commerceSyncStream,
  result: z.object({ comparedRevision: revision, behind: z.boolean(), needsSnapshot: z.boolean() }).nullable(),
});
export const commerceProjection = z.object({
  resourceId: id, revision, payload: commerceChannelView,
});
export const commerceSnapshotView = z.object({
  id, state: z.literal("applied"), baseCursor: id, expiresAt: at, schemaRevision: z.literal(1),
});
export const commerceChangePage = z.object({
  items: z.array(z.object({
    eventId: id, resourceId: id, revision, operation: z.enum(["upsert", "tombstone"]),
    payload: commerceProjection.optional(),
  })),
  nextCursor: id.nullable(), highWatermark: id,
});
export const commercePage = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });
