import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";

const requiredText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]*$/u);

export const salesOrderDraftCurrency = z.enum([
  "EUR",
  "USD",
  "GBP",
  "CHF",
  "USDC",
]);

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

export const salesOrderDraftLine = z.strictObject({
  id: z.uuid(),
  description: requiredText(500),
  quantity: z.int().positive().max(1_000_000),
  unit: requiredText(32),
  unitNet: requiredText(80),
  taxBasisPoints: z.int().min(0).max(10_000),
});

const draftFields = z.strictObject({
  customerId: z.uuid(),
  address: salesOrderDraftAddress,
  currency: salesOrderDraftCurrency,
  lines: z
    .array(salesOrderDraftLine)
    .min(1)
    .max(100)
    .refine(
      (lines) =>
        new Set(lines.map(({ id }) => id.toLowerCase())).size === lines.length,
      "Line IDs must be unique",
    ),
});

export const salesOrderDraftInput = draftFields.extend({
  id: z.uuid().describe("Project-scoped key for replaying this create request"),
});

export const salesOrderDraftParams = z.strictObject({ id: z.uuid() });

export const salesOrderDraftPatch = draftFields.partial().extend({
  expectedVersion: z.int().positive().max(2_147_483_647),
});

export const salesOrderDraftSnapshot = draftFields.extend({
  schemaVersion: z.literal(1),
  customerName: z.string().min(1),
});

export const salesOrderDraftView = draftFields.extend({
  id: z.uuid(),
  reference: z.string(),
  status: z.literal("draft"),
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
  customerName: z.string().min(1),
});

export type SalesOrderDraftInput = z.infer<typeof salesOrderDraftInput>;
export type SalesOrderDraftPatch = z.infer<typeof salesOrderDraftPatch>;
export type SalesOrderDraftSnapshot = z.infer<typeof salesOrderDraftSnapshot>;
export type SalesOrderDraftView = z.infer<typeof salesOrderDraftView>;
