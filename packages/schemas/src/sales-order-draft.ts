import { z } from "zod";
import { salesDiscountApprovalView } from "./sales-discount-approval.ts";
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
  salesLinePriceSource,
  salesLineTotalsView,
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

export const salesOrderDraftLine = lineFields.refine(
  singleSource,
  "Choose one valid catalog source",
);
const projectedLine = lineFields
  .extend({
    unitSnapshot: salesQuantitySnapshot.optional(),
  })
  .refine(singleSource, "Choose one valid catalog source");

const storedLine = lineFields
  .extend({
    setSnapshot: setSnapshot.optional(),
    setComposition: setComposition.optional(),
    effectiveUnitNet: z.string().optional(),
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
  promisedDeliveryOn: z.iso.date().nullable().optional(),
  lines: draftLines(salesOrderDraftLine),
});

export const salesOrderDraftInput = draftFields.extend({
  processProfileKind: salesProcessKind.optional(),
  id: z.uuid().describe("Project-scoped key for replaying this create request"),
  immediateSale: z.literal(true).optional(),
});

export const salesOrderDraftParams = z.strictObject({ id: z.uuid() });

export const salesOrderDraftPatch = draftFields.partial().extend({
  lines: draftLines(projectedLine).optional(),
  expectedVersion: z.int().positive().max(2_147_483_647),
});

export const salesOrderDraftSnapshot = draftFields.extend({
  schemaVersion: z.literal(1),
  lines: draftLines(storedLine),
  customerName: z.string().min(1),
});

export const salesOrderDraftView = draftFields.extend({
  processProfile: salesOrderProcessProfile.optional(),
  discountApproval: salesDiscountApprovalView.optional(),
  lines: draftLines(projectedLine),
  id: z.uuid(),
  reference: z.string(),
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
