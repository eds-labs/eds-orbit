import { salesOrderCustomerReferences } from "./sales-order-customer-references.ts";
import { z } from "zod";
import { selectedPaymentConditions } from "./payment-conditions.ts";
import { projectCompanyProfile } from "./project-company-data.ts";
import { languageCode } from "./project-settings.ts";
import { salesBusinessType } from "./sales-customer-conditions.ts";
import { salesDocumentAddresses } from "./sales-document-addresses.ts";
import {
  salesCurrencies,
  salesLineArticleName,
  salesLineDescription,
  salesLineDiscount,
  salesLineQuantity,
  salesLineTax,
  salesLineUnitCode,
  salesQuantitySnapshot,
} from "./sales-line.ts";

const positiveRevision = z.int().positive().max(2_147_483_647);
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const decimal = z.string().regex(/^\d+(?:\.\d+)?$/);
const humanText = z.string().trim().min(1);

export const issueSalesOrderConfirmationInput = z.strictObject({
  expectedRevision: positiveRevision,
  issuerReleaseId: z.uuid().toLowerCase(),
  confirmed: z.literal(true),
});

export const salesOrderConfirmationSorts = [
  "number",
  "orderRevision",
  "issuedAt",
] as const;

export const salesOrderConfirmationListQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\x00]*$/u)
    .optional(),
  sort: z.enum(salesOrderConfirmationSorts).default("orderRevision"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const monetaryTotals = z.strictObject({
  net: decimal,
  tax: decimal,
  gross: decimal,
});

const issuerProfileFields = projectCompanyProfile
  .pick({
    legalName: true,
    legalForm: true,
    taxNumber: true,
    vatId: true,
    registerName: true,
    registerNumber: true,
  })
  .partial().shape;

export const salesOrderConfirmationIssuer = z.object({
  ...issuerProfileFields,
  legalName: humanText.max(160),
  address: projectCompanyProfile.shape.address.partial().extend({
    street: humanText.max(160),
    country: countryCode,
    houseNumber: z.string().max(40).optional(),
    extra: z.string().max(200).optional(),
  }),
  contact: z.string().max(500).optional(),
});

export const salesOrderConfirmationLine = monetaryTotals.extend({
  lineId: z.uuid(),
  sourceLineId: z.uuid().optional(),
  description: humanText.max(500),
  articleName: salesLineArticleName.optional(),
  salesDescription: salesLineDescription.nullable().optional(),
  quantity: salesLineQuantity,
  unitCode: salesLineUnitCode.optional(),
  unitSnapshot: salesQuantitySnapshot.optional(),
  unitNet: decimal,
  discountBasisPoints: salesLineDiscount.optional(),
  taxBasisPoints: salesLineTax,
});

export const salesOrderConfirmationSnapshot = z.strictObject({
  schemaVersion: z.literal(1),
  number: humanText.max(160),
  orderId: z.uuid(),
  orderReference: humanText.max(160),
  customerReferences: salesOrderCustomerReferences.optional(),
  orderRevision: positiveRevision,
  issuedAt: z.iso.datetime(),
  issuer: salesOrderConfirmationIssuer,
  recipient: z.strictObject({
    name: humanText.max(500),
    address: humanText.max(700),
    country: countryCode,
  }),
  currency: salesCurrencies,
  contentLanguage: languageCode.optional(),
  businessType: salesBusinessType,
  sourceOffer: z
    .strictObject({
      id: z.uuid(),
      revision: positiveRevision,
      externalKey: humanText.max(160),
    })
    .optional(),
  documentAddresses: salesDocumentAddresses.optional(),
  paymentConditions: selectedPaymentConditions.optional(),
  deliveryTerms: humanText.max(1000).optional(),
  shippingMethod: humanText.max(1000).optional(),
  destination: z
    .strictObject({
      kind: z.enum(["delivery", "pickup", "service"]),
      country: countryCode,
    })
    .optional(),
  lines: z.array(salesOrderConfirmationLine).min(1).max(100),
  totals: monetaryTotals,
});

export const salesOrderConfirmationListItem = z.strictObject({
  id: z.uuid(),
  orderId: z.uuid(),
  number: z.string(),
  orderRevision: positiveRevision,
  issuedAt: z.iso.datetime(),
});

export const salesOrderConfirmationListView = z.strictObject({
  items: z.array(salesOrderConfirmationListItem).max(100),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive().max(100),
});

export const salesOrderConfirmationView = salesOrderConfirmationListItem.extend(
  {
    issuerReleaseId: z.uuid(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    snapshot: salesOrderConfirmationSnapshot,
  },
);

export const salesOrderConfirmationIssuersView = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      legalName: z.string(),
      releasedAt: z.iso.datetime(),
    }),
  ),
});

export type SalesOrderConfirmationIssue = z.output<
  typeof issueSalesOrderConfirmationInput
>;
export type SalesOrderConfirmationSnapshot = z.output<
  typeof salesOrderConfirmationSnapshot
>;
export type SalesOrderConfirmationList = z.output<
  typeof salesOrderConfirmationListView
>;
export type SalesOrderConfirmation = z.output<
  typeof salesOrderConfirmationView
>;
export type SalesOrderConfirmationIssuers = z.output<
  typeof salesOrderConfirmationIssuersView
>;
