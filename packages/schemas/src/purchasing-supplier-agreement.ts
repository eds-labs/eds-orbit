import { z } from "zod";

export const supplierAgreementQuery = z.strictObject({
  q: z.string().trim().max(100).default(""),
});

const date = z.iso.date().refine((value) => !value.startsWith("0000-"));
const revision = z.strictObject({
  revisionId: z.uuid(),
  title: z.string(),
  number: z.int().positive(),
  approvedAt: z.iso.datetime(),
  active: z.boolean(),
});

export const supplierAgreementView = z.strictObject({
  version: z.int().positive(),
  linked: z.boolean(),
  available: z.boolean(),
  current: revision
    .extend({
      validFrom: date.nullable(),
      validUntil: date.nullable(),
      applicability: z.enum(["undated", "scheduled", "effective", "expired"]),
    })
    .nullable(),
  choices: z.array(revision).max(25),
  hasMore: z.boolean(),
});

export const supplierAgreementUpdate = z
  .strictObject({
    version: z.int().positive(),
    revisionId: z.uuid().toLowerCase().nullable(),
    validFrom: date.nullable().optional(),
    validUntil: date.nullable().optional(),
  })
  .refine(
    ({ revisionId, validFrom, validUntil }) =>
      Boolean(revisionId) || (!validFrom && !validUntil),
  );

export const purchaseOrderAgreement = revision.omit({ active: true }).extend({
  supplierVersion: z.int().positive(),
  validFrom: date,
  validUntil: date.nullable(),
  priceOn: date,
});

export type SupplierAgreementView = z.output<typeof supplierAgreementView>;
export type SupplierAgreementUpdate = z.output<typeof supplierAgreementUpdate>;
export type PurchaseOrderAgreement = z.output<typeof purchaseOrderAgreement>;
