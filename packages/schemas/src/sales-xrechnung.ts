import { z } from "zod";

export const salesXRechnungProfile = "XRechnung UBL 3.0.2";
const uuid = z.uuid().toLowerCase();
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]+$/u);
const syntheticAddress = z
  .email()
  .max(254)
  .refine((value) => value.toLowerCase().endsWith(".invalid"));
const kind = z.enum(["invoice", "correction"]);

export const salesXRechnungIssueData = z.strictObject({
  buyerReference: text(160),
  issuerEmail: syntheticAddress,
  buyerEmail: syntheticAddress,
  issuerContactName: text(160),
  issuerContactPhone: text(40),
  paymentIban: z
    .string()
    .trim()
    .regex(/^DE[0-9]{20}$/u),
});

export const salesXRechnungInvoiceParams = z.strictObject({
  projectId: uuid,
  id: uuid,
});
export const salesXRechnungDocumentParams = salesXRechnungInvoiceParams.extend({
  kind,
  documentId: uuid,
});
export const salesXRechnungExportInput = z.strictObject({});

export const salesXRechnungIssue = z.strictObject({
  code: z.string().min(1).max(100),
  severity: z.enum(["error", "warning"]),
  message: z.string().min(1).max(500),
});

export const salesXRechnungArtifact = z.strictObject({
  kind,
  documentId: uuid,
  status: z.enum(["not_exported", "valid", "invalid", "not_eligible"]),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  issues: z.array(salesXRechnungIssue).max(50),
});

export const salesXRechnungView = z.strictObject({
  active: z.boolean(),
  invoice: salesXRechnungArtifact,
  corrections: z.array(salesXRechnungArtifact),
  profile: z.literal(salesXRechnungProfile),
});

export type SalesXRechnungIssueData = z.output<typeof salesXRechnungIssueData>;
export type SalesXRechnungIssue = z.output<typeof salesXRechnungIssue>;
export type SalesXRechnungArtifact = z.output<typeof salesXRechnungArtifact>;
export type SalesXRechnungView = z.output<typeof salesXRechnungView>;
export type SalesXRechnungDocumentParams = z.output<
  typeof salesXRechnungDocumentParams
>;
