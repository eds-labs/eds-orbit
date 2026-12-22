import { z } from "zod";
import { salesDiscountApprovalView } from "./sales-discount-approval.ts";
import { salesOrderProcessProfile } from "./sales-process-profiles.ts";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import { selectedPaymentConditions } from "./payment-conditions.ts";
import { salesBusinessType } from "./sales-customer-conditions.ts";
import { languageCode } from "./project-settings.ts";
import { salesDocumentAddresses } from "./sales-document-addresses.ts";
import { salesDeliveryDetails } from "./sales-delivery-details.ts";
import { salesCurrencies, salesLineTotalsView } from "./sales-line.ts";
import {
  salesOrderDraftInput,
  salesOrderDraftPatch,
} from "./sales-order-draft.ts";

const destinationKind = z.enum(["delivery", "pickup", "service"]);
const expectedVersion = z.int().positive().max(2_147_483_646);
export const salesOrderReleaseApprovalHash = z
  .string()
  .regex(/^[0-9a-f]{64}$/u);

export const salesOrderReleasePreviewQuery = z.strictObject({
  destinationKind: destinationKind.optional(),
});

export const salesOrderReleaseInput = salesOrderReleasePreviewQuery.extend({
  expectedVersion,
  approvalHash: salesOrderReleaseApprovalHash,
  confirmed: z.literal(true),
});

const saveAndReleaseRequest = salesOrderReleasePreviewQuery.extend({
  requestId: z.uuid().toLowerCase(),
});

export const salesOrderSaveAndReleaseInput = z.union([
  saveAndReleaseRequest.extend({ draft: salesOrderDraftInput }),
  saveAndReleaseRequest.extend({
    draftId: z.uuid(),
    patch: salesOrderDraftPatch,
  }),
]);

export const salesOrderSaveAndReleaseView = z.strictObject({ id: z.uuid() });

export const salesOrderReleasePreviewView = z.strictObject({
  processProfile: salesOrderProcessProfile.optional(),
  discountApproval: salesDiscountApprovalView.optional(),
  expectedVersion,
  approvalHash: salesOrderReleaseApprovalHash,
  businessType: salesBusinessType,
  currency: salesCurrencies,
  contentLanguage: languageCode.optional(),
  documentAddresses: salesDocumentAddresses.optional(),
  promisedDeliveryOn: z.iso.date().optional(),
  recipient: z.strictObject({
    name: z.string().min(1),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/u)
      .refine(isErpCountryCode),
    address: z.string().min(1),
  }),
  destination: z.strictObject({
    kind: destinationKind,
    country: z
      .string()
      .regex(/^[A-Z]{2}$/u)
      .refine(isErpCountryCode),
  }),
  paymentConditions: selectedPaymentConditions.optional(),
  deliveryDetails: salesDeliveryDetails.optional(),
  amounts: salesLineTotalsView,
});

export type SalesOrderReleasePreview = z.output<
  typeof salesOrderReleasePreviewView
>;
