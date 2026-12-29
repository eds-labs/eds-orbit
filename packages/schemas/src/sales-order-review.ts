import { reservationSummaryView } from "./sales-reservation-lifecycle.ts";
import { z } from "zod";

export const orderReviewId = z.uuid().toLowerCase();
const revision = z.int().positive();
const expectedVersion = z.int().nonnegative();

export const orderReviewSourceKind = z.enum(["orbit", "shop", "marketplace", "import"]);
export const orderReviewSource = z.strictObject({
  kind: orderReviewSourceKind,
  shopId: orderReviewId.optional(),
  marketplaceId: orderReviewId.optional(),
  sourceId: orderReviewId.optional(),
});
export const orderReviewScope = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("project") }),
  z.strictObject({ kind: z.literal("source_type"), key: orderReviewSourceKind }),
  z.strictObject({ kind: z.enum(["shop", "marketplace", "source"]), key: orderReviewId }),
]);

const paymentMethod = z.strictObject({
  methodId: orderReviewId,
  kind: z.enum(["prepaid", "invoice", "cod"]),
});
export const orderReviewPolicy = z.strictObject({
  mode: z.enum(["review", "automatic"]),
  stock: z.enum(["full", "backorder"]),
  partialDelivery: z.boolean(),
  payments: z.array(paymentMethod).max(100).refine(
    (items) => new Set(items.map(({ methodId }) => methodId)).size === items.length,
    "Duplicate payment methods",
  ),
});
export const orderReviewConditions = orderReviewPolicy.partial();
export const orderReviewRulesResolved = z.strictObject({
  policy: orderReviewPolicy,
  revisions: z.array(orderReviewId),
  conflict: z.boolean(),
});
export const orderReviewRule = z.strictObject({
  id: orderReviewId,
  version: revision,
  scope: orderReviewScope,
  conditions: orderReviewConditions,
  state: z.enum(["draft", "active", "paused"]),
});
export const orderReviewRuleList = z.strictObject({ items: z.array(orderReviewRule) });
export const orderReviewRuleInput = z.strictObject({
  scope: orderReviewScope,
  conditions: orderReviewConditions,
  expectedVersion,
});

export const orderReviewPaymentEvidence = z.strictObject({
  state: z.enum(["paid", "pending", "refunded", "disputed"]),
  reference: z.string().trim().min(1).max(200),
  currency: z.string().regex(/^[A-Z]{3}$/u),
  amount: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/u),
  verifiedAt: z.iso.datetime(),
});

export const orderReviewReason = z.strictObject({
  code: z.string(),
  level: z.enum(["hard", "review", "waiting", "informational"]),
  lineId: orderReviewId.optional(),
  amounts: z.strictObject({
    field: z.enum(["net", "tax", "gross", "shippingGross", "unitNet", "payment"]),
    currency: z.string().regex(/^[A-Z]{3}$/u),
    expected: z.string(),
    actual: z.string(),
  }).optional(),
});
export const orderReviewAssessment = z.strictObject({
  reasons: z.array(orderReviewReason),
  expectedVersion: revision.optional(),
  approvalHash: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  partialDeliveryAllowed: z.boolean(),
  readyAfterRelease: z.boolean(),
});
export const orderReviewScenario = z.enum([
  "valid", "missing_address", "unpaid", "unmapped", "short_stock", "blocked",
  "price_mismatch", "tax_mismatch", "shipping_method_missing", "discount_pending",
]);
export const orderReviewRuleTestInput = z.strictObject({
  scope: orderReviewScope,
  conditions: orderReviewConditions,
  source: orderReviewSource.optional(),
  orderId: orderReviewId.optional(),
  scenario: orderReviewScenario.optional(),
}).refine(({ orderId, scenario }) => Boolean(orderId) !== Boolean(scenario), {
  message: "Choose an order or a synthetic scenario",
});
export const orderReviewRuleTest = orderReviewRulesResolved.extend({
  assessment: orderReviewAssessment,
});

export const orderReviewStatus = z.enum([
  "draft", "pending", "needs_review", "waiting", "released", "failed",
]);
const orderReviewCommerce = z.strictObject({
  externalOrderNumber: z.string(),
  channelName: z.string().nullable(),
  importStatus: z.string(),
  reservationStatus: z.enum(["native", "awaiting_handoff", "bound"]),
  issueCodes: z.array(z.string()),
});
export type OrderReviewCommerce = z.infer<typeof orderReviewCommerce>;

export const orderReviewView = z.strictObject({
  id: orderReviewId,
  orderId: orderReviewId.nullable(),
  orderVersion: revision.optional(),
  version: revision,
  source: orderReviewSource,
  status: orderReviewStatus,
  reasons: z.array(orderReviewReason),
  orderReference: z.string().nullable().optional(),
  canRelease: z.boolean().optional(),
  canRecheck: z.boolean().optional(),
  sourceReference: z.string().nullable().optional(),
  commerce: orderReviewCommerce.optional(),
  reservationLifecycle: reservationSummaryView.optional(),
  readyAfterRelease: z.boolean().optional(),
  submitted: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export const orderReviewList = z.strictObject({
  items: z.array(orderReviewView),
  nextCursor: orderReviewId.nullable(),
});
export const orderReviewQuery = z.strictObject({
  orderId: orderReviewId.optional(),
  status: orderReviewStatus.optional(),
  cursor: orderReviewId.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const orderReviewVersionInput = z.strictObject({ expectedVersion: revision });
export const orderReviewSubmitInput = orderReviewVersionInput.extend({ orderId: orderReviewId });
export const orderReviewReleaseInput = orderReviewVersionInput.extend({
  reason: z.string().trim().min(1).max(500).optional(),
});

export const orderReviewHoldKind = z.enum(["customer", "order"]);
export const orderReviewHold = z.strictObject({
  active: z.boolean(),
  reason: z.string().nullable(),
  version: expectedVersion,
});
export const orderReviewHoldInput = z.strictObject({
  active: z.boolean(),
  reason: z.string().trim().min(1).max(500),
  expectedVersion,
});

export type OrderReviewSource = z.infer<typeof orderReviewSource>;
export type OrderReviewScope = z.infer<typeof orderReviewScope>;
export type OrderReviewPolicy = z.infer<typeof orderReviewPolicy>;
export type OrderReviewConditions = z.infer<typeof orderReviewConditions>;
export type OrderReviewRulesResolved = z.infer<typeof orderReviewRulesResolved>;
export type OrderReviewRule = z.infer<typeof orderReviewRule>;
export type OrderReviewRuleInput = z.infer<typeof orderReviewRuleInput>;
export type OrderReviewRuleTestInput = z.infer<typeof orderReviewRuleTestInput>;
export type OrderReviewRuleTest = z.infer<typeof orderReviewRuleTest>;
export type OrderReviewPaymentEvidence = z.infer<typeof orderReviewPaymentEvidence>;
export type OrderReviewReason = z.infer<typeof orderReviewReason>;
export type OrderReviewAssessment = z.infer<typeof orderReviewAssessment>;
export type OrderReviewStatus = z.infer<typeof orderReviewStatus>;
export type OrderReviewView = z.infer<typeof orderReviewView>;
export type OrderReviewList = z.infer<typeof orderReviewList>;
export type OrderReviewQuery = z.infer<typeof orderReviewQuery>;
export type OrderReviewVersionInput = z.infer<typeof orderReviewVersionInput>;
export type OrderReviewSubmitInput = z.infer<typeof orderReviewSubmitInput>;
export type OrderReviewReleaseInput = z.infer<typeof orderReviewReleaseInput>;
export type OrderReviewHoldKind = z.infer<typeof orderReviewHoldKind>;
export type OrderReviewHold = z.infer<typeof orderReviewHold>;
export type OrderReviewHoldInput = z.infer<typeof orderReviewHoldInput>;
