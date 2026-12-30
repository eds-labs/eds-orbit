import { salesFreightReview } from "./sales-shipping-agreement.ts";
import { salesOrderListItem } from "./sales-order-list.ts";
import { salesOrderDraftReference } from "./sales-order-reference.ts";
import { salesOrderCustomerReferences } from "./sales-order-customer-references.ts";
import { z } from "zod";
import { commercePartnerOrderSourceView } from "./commerce-partner-history.ts";
import { crossBorderInvoiceTreatment } from "./sales-cross-border-evidence.ts";
import { languageCode } from "./project-settings.ts";
import { salesDiscountApprovalView } from "./sales-discount-approval.ts";
import { salesOrderProcessProfile } from "./sales-process-profiles.ts";
import { customerReplacement } from "./customer-return-replacement.ts";
import {
  issuedInstallment,
  paymentTermSnapshot,
  selectedPaymentConditions,
} from "./payment-conditions.ts";
import { salesDeliveryDetails } from "./sales-delivery-details.ts";
import { salesDeliveryDestination } from "./sales-delivery-assistant.ts";
import { salesDeliveryFollowupView } from "./sales-delivery-followup.ts";
import { salesDeliveryKinds } from "./sales-delivery-list.ts";
import { salesDocumentAddresses } from "./sales-document-addresses.ts";
import { salesImmediateSaleReference } from "./sales-immediate-sale.ts";
import { salesInvoiceDraftDeliverySources } from "./sales-invoice-draft.ts";
import { salesInvoiceAdvanceApplication, salesOrderAdvanceView } from "./sales-order-advance.ts";
import { salesOrderDraftAddress } from "./sales-order-draft.ts";
import { salesInvoiceSettlement } from "./sales-settlement.ts";
import { salesInvoiceSourceState } from "./sales-invoice-list.ts";
import {
  salesCurrencies,
  salesLineQuantity,
  salesLineTotalsView,
  salesQuantitySnapshot,
  salesQuantityValue,
} from "./sales-line.ts";

export const salesRecordKind = z.enum([
  "offer",
  "order",
  "delivery",
  "invoice",
  "confirmation",
]);
export type SalesRecordKind = z.output<typeof salesRecordKind>;

export const salesRecordParams = z.object({
  id: z.uuid(),
  kind: salesRecordKind,
});

const line = z.object({
  description: z.string(),
  quantity: salesLineQuantity,
  unitSnapshot: salesQuantitySnapshot.optional(),
  unitNet: z.string().optional(),
});

const earlyPaymentDiscount = paymentTermSnapshot.shape.discount
  .unwrap()
  .extend({
    until: z.iso.date().optional(),
  });

const salesRelatedDocument = z.object({
  kind: z.enum(["delivery", "invoice", "return"]),
  id: z.uuid(),
  reference: z.string(),
  documentDate: z.iso.date().optional(),
  paymentStatus: z.enum(["open", "partially_paid", "settled"]).optional(),
  settlement: salesInvoiceSettlement.optional(),
});

const deliveryOrderSource = z.object({
  kind: z.literal("order"),
  id: z.uuid(),
  reference: z.string(),
  revision: z.int().positive().optional(),
});

const invoiceAllocation = z.strictObject({
  id: z.uuid(),
  invoiceLineId: z.uuid(),
  orderId: z.uuid(),
  orderReference: z.string(),
  orderLineId: z.uuid(),
  orderRevision: z.int().positive().nullable(),
  deliveryId: z.uuid().nullable(),
  deliveryReference: z.string().nullable(),
  serviceProofId: z.uuid().optional(),
  serviceProofReference: z.string().optional(),
  performedOn: z.iso.date().optional(),
  quantity: salesQuantityValue,
  unitCode: z.string().nullable(),
  amount: z.string(),
  tax: z.string(),
});

export const salesRepresentativeReference = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("assigned"),
    representativeId: z.uuid(),
    representativeName: z.string().min(1),
    ruleKey: z.string().min(1),
    ruleVersion: z.int().positive(),
  }),
  z.strictObject({ status: z.literal("unassigned") }),
  z.strictObject({ status: z.literal("unavailable") }),
]);

export type SalesRepresentativeReference = z.output<typeof salesRepresentativeReference>;

export const salesRecordView = z.object({
  netValue: salesOrderListItem.shape.orderValue.unwrap().optional(),
  orderTotals: salesLineTotalsView.shape.totals
    .pick({ net: true, tax: true, gross: true })
    .extend({ currency: salesCurrencies })
    .optional(),
  customerFreight: salesFreightReview.optional(),
  availability: salesOrderListItem.shape.availability.optional(),
  shippingStatus: salesOrderListItem.shape.shippingStatus.optional(),
  stockReviewRequired: z.literal(true).optional(),
  ...salesRecordParams.shape,
  reference: z.string(),
  draftReference: salesOrderDraftReference.optional(),
  customerName: z.string().optional(),
  createdAt: z.iso.datetime(),
  state: z.enum(["accepted", "open", "closed", "draft"]).optional(),
  revision: z.int().positive().optional(),
  orderVersion: z.int().positive().optional(),
  orderCustomerId: z.uuid().optional(),
  commerce: commercePartnerOrderSourceView.optional(),
  orderChangeAvailable: z.boolean().optional(),
  reservationAvailable: z.boolean().optional(),
  serviceOnly: z.boolean().optional(),
  immediateSale: z.literal(true).optional(),
  noChargeReplacement: z.literal(true).optional(),
  replacements: z.array(customerReplacement).optional(),
  invoiceImmediateSale: salesImmediateSaleReference.optional(),
  crossBorderTax: crossBorderInvoiceTreatment.optional(),
  paymentConditions: selectedPaymentConditions.optional(),
  orderAdvance: salesOrderAdvanceView.optional(),
  processProfile: salesOrderProcessProfile.optional(),
  discountApproval: salesDiscountApprovalView.optional(),
  deliveryFollowup: salesDeliveryFollowupView.optional(),
  advanceApplication: salesInvoiceAdvanceApplication.optional(),
  representativeReference: salesRepresentativeReference.optional(),
  release: z
    .object({
      source: z.enum(["direct", "offer"]),
      revision: z.int().positive(),
      releasedAt: z.iso.datetime().optional(),
      confirmationId: z.uuid().optional(),
    })
    .optional(),
  documentDate: z.iso.date().optional(),
  deliveryKind: z.enum(salesDeliveryKinds).optional(),
  deliveryDestination: salesDeliveryDestination.optional(),
  dueDate: z.iso.date().optional(),
  earlyPaymentDiscount: earlyPaymentDiscount.optional(),
  installments: z.array(issuedInstallment).min(2).max(12).optional(),
  documentAddresses: salesDocumentAddresses.optional(),
  draftAddress: salesOrderDraftAddress.optional(),
  contentLanguage: languageCode.optional(),
  deliveryDetails: salesDeliveryDetails.optional(),
  currency: z.string().optional(),
  total: z.string().optional(),
  pdfAvailable: z.boolean().optional(),
  source: salesRecordParams
    .extend({ reference: z.string(), revision: z.int().positive().optional() })
    .optional(),
  sources: z.array(deliveryOrderSource).min(2).max(25).optional(),
  customerReferences: salesOrderCustomerReferences.optional(),
  promisedDeliveryOn: z.iso.date().optional(),
  invoiceSourceState: salesInvoiceSourceState.optional(),
  invoiceDeliverySources: salesInvoiceDraftDeliverySources.optional(),
  settlement: salesInvoiceSettlement.optional(),
  accountingStatus: z.enum(["posted", "pending", "not_required"]).optional(),
  financeHandoffAvailable: z.boolean().optional(),
  invoiceFinanceCategoryNeeds: z
    .array(z.strictObject({ id: z.uuid(), description: z.string() }))
    .max(100)
    .optional(),
  invoiceAllocations: z.array(invoiceAllocation).optional(),
  relatedDocuments: z.array(salesRelatedDocument).optional(),
  lines: z
    .array(
      line.extend({
        id: z.uuid().optional(),
        position: z.int().positive().optional(),
        positionId: z.uuid().optional(),
        source: deliveryOrderSource.optional(),
        sourceOfferLineId: z.uuid().optional(),
        sourceDraftLineId: z.uuid().optional(),
        articleName: z.string().optional(),
        articleNumber: z.string().optional(),
        unit: z.string().optional(),
        taxBasisPoints: z.int().min(0).max(10_000).optional(),
        shippingCharge: z.literal(true).optional(),
        itemId: z.uuid().optional(),
        articleId: z.uuid().optional(),
        reserved: salesQuantityValue.optional(),
        delivered: salesQuantityValue.optional(),
        performed: salesQuantityValue.optional(),
        serviceEligible: z.boolean().optional(),
        requiresServiceProof: z.boolean().optional(),
        canceled: salesQuantityValue.optional(),
        outstanding: salesQuantityValue.optional(),
      }),
    )
    .max(100),
});

export type SalesRecord = z.output<typeof salesRecordView>;
