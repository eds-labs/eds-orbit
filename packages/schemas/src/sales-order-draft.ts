import { salesLineTaxEvidence, salesTaxContext } from "./sales-tax.ts";
import { salesShippingAgreement, shippingAgreementTerms } from "./sales-shipping-agreement.ts";
import { salesOrderCustomerReferences } from "./sales-order-customer-references.ts";
import { z } from "zod";
import { selectedPaymentConditions } from "./payment-conditions.ts";
import { languageCode } from "./project-settings.ts";
import { salesDeliveryDetails } from "./sales-delivery-details.ts";
import { salesDiscountApprovalView } from "./sales-discount-approval.ts";
import { salesOrderDraftReference } from "./sales-order-reference.ts";
import {
  salesOrderProcessProfile,
  salesProcessKind,
} from "./sales-process-profiles.ts";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import { bomQuery, setComposition, setSnapshot } from "./inventory-bundles.ts";
import {
  salesCurrencies,
  salesLineArticleName,
  salesLineDescription,
  salesLineLocalizedTexts,
  salesLineMoneyInput,
  salesLineDiscount,
  salesLineQuantity,
  salesLineTax,
  salesLinePriceSource,
  salesLineTotalsView,
  salesOrderShippingCharge,
  salesLineUnit,
  salesLineUnitCode,
  salesQuantitySnapshot,
} from "./sales-line.ts";

const requiredText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]*$/u);

export const salesOrderDraftCurrency = salesCurrencies;

export const salesOrderDraftAddress = z.strictObject({
  street: requiredText(200),
  houseNumber: requiredText(40).optional(),
  extra: requiredText(200).optional(),
  postalCode: requiredText(30),
  city: requiredText(150),
  region: requiredText(150).optional(),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/u)
    .refine(isErpCountryCode),
});

const draftTermFields = {
  freight: shippingAgreementTerms.nullable().optional(),
  contentLanguage: languageCode.optional(),
  shippingAddress: z.union([salesOrderDraftAddress, z.literal("billing")]).nullable().optional(),
};

export const salesOrderDraftTermsInput = z.strictObject({
  ...draftTermFields,
  contentLanguage: languageCode.nullable().optional(),
  paymentMethodId: z.uuid().nullable().optional(),
  paymentTermId: z.uuid().nullable().optional(),
  refreshPaymentConditions: z.literal(true).optional(),
  deliveryDetails: salesDeliveryDetails.omit({ shippingMethod: true }).partial().optional(),
  shippingMethodId: z.uuid().toLowerCase().nullable().optional(),
});

export const salesOrderDraftTerms = z.strictObject({
  ...draftTermFields,
  paymentConditions: selectedPaymentConditions.optional(),
  deliveryDetails: salesDeliveryDetails.optional(),
});

export const salesOrderDraftCustomerDefaults = z.strictObject({
  address: salesOrderDraftAddress.optional(),
  currency: salesOrderDraftCurrency.optional(),
  terms: salesOrderDraftTerms,
});

const orderPriceFingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const orderPriceScope = z.enum(["customer", "group", "list", "standard"]);
const orderPriceSource = z.enum(["price_book", "manual"]);
export const orderPriceSelection = z.strictObject({
  fingerprint: orderPriceFingerprint,
  source: orderPriceSource.optional(),
  overrideReason: requiredText(500).optional(),
});
export const orderAppliedPrice = z.strictObject({
  fingerprint: orderPriceFingerprint,
  on: z.iso.date(),
  unitNet: z.string(),
  unitCode: salesLineUnitCode,
  source: orderPriceSource,
  scope: orderPriceScope.optional(),
  tier: z.string().nullable(),
  requiresOverride: z.boolean(),
});
export const orderPriceEvidence = z.strictObject({
  applied: orderAppliedPrice,
  snapshot: z.record(z.string(), z.json()),
  override: z.strictObject({ userId: z.uuid(), reason: requiredText(500) }).optional(),
});

export const orderDraftPricePreviewLine = z.strictObject({
  id: z.uuid(),
  itemId: z.uuid().nullable().optional(),
  articleId: z.uuid().nullable().optional(),
  setLocation: bomQuery.shape.location,
  unit: salesLineUnit.optional(),
  unitCode: salesLineUnitCode.optional(),
  quantity: salesLineQuantity,
  taxBasisPoints: salesLineTax,
  discountBasisPoints: salesLineDiscount.optional(),
  manualUnitNet: z.string().trim().min(1).max(80).optional(),
}).refine(({ itemId, articleId, setLocation }) =>
  Boolean(itemId) !== Boolean(articleId) && (!setLocation || Boolean(articleId)),
);

export const orderDraftPricePreviewInput = z.strictObject({
  customerId: z.uuid(),
  currency: salesCurrencies,
  lines: z.array(orderDraftPricePreviewLine).min(1).max(100)
    .refine((lines) => new Set(lines.map(({ id }) => id.toLowerCase())).size === lines.length),
});
export const orderDraftPricePreviewView = z.strictObject({
  lines: z.array(z.discriminatedUnion("status", [
    orderAppliedPrice.extend({
      id: z.uuid(),
      status: z.literal("resolved"),
      referenceNet: z.strictObject({ unit: salesLineUnitCode, net: z.string() }).optional(),
    }),
    z.strictObject({
      id: z.uuid(),
      status: z.enum(["unresolved", "conflict", "not_available", "approval_required"]),
      reason: z.string(),
      managed: z.boolean(),
    }),
  ])).max(100),
});
export type OrderDraftPricePreviewInput = z.output<typeof orderDraftPricePreviewInput>;
export type OrderDraftPricePreviewView = z.output<typeof orderDraftPricePreviewView>;
export type OrderAppliedPrice = z.output<typeof orderAppliedPrice>;
export type OrderPriceEvidence = z.output<typeof orderPriceEvidence>;

const lineFields = salesLineMoneyInput.extend({
  id: z.uuid(),
  description: requiredText(500),
  unit: salesLineUnit,
  unitCode: salesLineUnitCode.optional(),
  itemId: z.uuid().nullable().optional(),
  articleId: z.uuid().nullable().optional(),
  setLocation: bomQuery.shape.location,
  articleName: salesLineArticleName.nullable().optional(),
  salesDescription: salesLineDescription.nullable().optional(),
  localizedTexts: salesLineLocalizedTexts.optional(),
  priceSource: salesLinePriceSource.optional(),
});

const singleSource = ({
  itemId,
  articleId,
  setLocation,
}: z.output<typeof lineFields>) =>
  !(itemId && articleId) && (!setLocation || Boolean(articleId));

export const salesOrderDraftLine = lineFields.extend({ pricing: orderPriceSelection.optional() }).refine(
  singleSource,
  "Choose one valid catalog source",
);
const patchLine = lineFields
  .extend({
    unitSnapshot: salesQuantitySnapshot.optional(),
    pricing: orderPriceSelection.optional(),
    appliedPrice: orderAppliedPrice.optional(),
    taxEvidence: salesLineTaxEvidence.optional(),
  })
  .refine(singleSource, "Choose one valid catalog source");
const projectedLine = lineFields
  .extend({
    unitSnapshot: salesQuantitySnapshot.optional(),
    appliedPrice: orderAppliedPrice.optional(),
    taxEvidence: salesLineTaxEvidence.optional(),
  })
  .refine(singleSource, "Choose one valid catalog source");

const storedLine = lineFields
  .extend({
    setSnapshot: setSnapshot.optional(),
    setComposition: setComposition.optional(),
    effectiveUnitNet: z.string().optional(),
    priceEvidence: orderPriceEvidence.optional(),
    taxEvidence: salesLineTaxEvidence.optional(),
    unitSnapshot: salesQuantitySnapshot.optional(),
  })
  .refine(singleSource, "Choose one valid catalog source");

function draftLines<T extends z.ZodType<{ id: string }>>(line: T) {
  return z
    .array(line)
    .min(1)
    .max(100)
    .refine(
      (lines) =>
        new Set(lines.map(({ id }) => id.toLowerCase())).size === lines.length,
      "Line IDs must be unique",
    );
}

const draftFields = z.strictObject({
  customerId: z.uuid(),
  address: salesOrderDraftAddress,
  currency: salesOrderDraftCurrency,
  customerReferences: salesOrderCustomerReferences.nullable().optional(),
  promisedDeliveryOn: z.iso.date().nullable().optional(),
  taxContext: salesTaxContext.nullable().optional(),
  lines: draftLines(salesOrderDraftLine),
});

export const salesOrderDraftInput = draftFields.extend({
  terms: salesOrderDraftTermsInput.optional(),
  processProfileKind: salesProcessKind.optional(),
  id: z.uuid().describe("Project-scoped key for replaying this create request"),
  immediateSale: z.literal(true).optional(),
});

export const salesOrderDraftParams = z.strictObject({ id: z.uuid() });

export const salesOrderDraftPatch = draftFields.partial().extend({
  terms: salesOrderDraftTermsInput.optional(),
  lines: draftLines(patchLine).optional(),
  expectedVersion: z.int().positive().max(2_147_483_647),
});

export const salesOrderDraftSnapshot = draftFields.extend({
  schemaVersion: z.literal(1),
  shippingAgreement: salesShippingAgreement.optional(),
  shippingCharge: salesOrderShippingCharge.optional(),
  terms: salesOrderDraftTerms.optional(),
  lines: draftLines(storedLine),
  customerName: z.string().min(1),
});

export const salesOrderDraftView = draftFields.extend({
  shippingAgreement: salesShippingAgreement.optional(),
  terms: salesOrderDraftTerms.optional(),
  processProfile: salesOrderProcessProfile.optional(),
  discountApproval: salesDiscountApprovalView.optional(),
  lines: draftLines(projectedLine),
  id: z.uuid(),
  reference: z.string(),
  draftReference: salesOrderDraftReference.optional(),
  status: z.literal("draft"),
  immediateSale: z.literal(true).optional(),
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
  amounts: salesLineTotalsView,
  customerName: z.string().min(1),
});

export type SalesOrderDraftInput = z.infer<typeof salesOrderDraftInput>;
export type SalesOrderDraftPatch = z.infer<typeof salesOrderDraftPatch>;
export type SalesOrderDraftSnapshot = z.infer<typeof salesOrderDraftSnapshot>;
export type SalesOrderDraftView = z.infer<typeof salesOrderDraftView>;
export type SalesOrderDraftLine = z.infer<typeof salesOrderDraftLine>;
export type SalesOrderDraftAddress = z.infer<typeof salesOrderDraftAddress>;
export type SalesOrderDraftTermsInput = z.infer<typeof salesOrderDraftTermsInput>;
export type SalesOrderDraftTerms = z.infer<typeof salesOrderDraftTerms>;
export type SalesOrderDraftCustomerDefaults = z.infer<typeof salesOrderDraftCustomerDefaults>;
