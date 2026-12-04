import { z } from "zod";

export const supplierAgreementQuery = z.strictObject({
  q: z.string().trim().max(100).default(""),
});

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
  current: revision.nullable(),
  choices: z.array(revision).max(25),
  hasMore: z.boolean(),
});

export const supplierAgreementUpdate = z.strictObject({
  version: z.int().positive(),
  revisionId: z.uuid().nullable(),
});

export type SupplierAgreementView = z.output<typeof supplierAgreementView>;
export type SupplierAgreementUpdate = z.output<typeof supplierAgreementUpdate>;
