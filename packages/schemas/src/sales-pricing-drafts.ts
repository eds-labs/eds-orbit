import { z } from "zod";
import {
  salesPriceCurrency,
  salesPriceDay,
  salesPriceDecimal,
} from "./sales-pricing.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const unitCode = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value));
const validity = {
  validFrom: salesPriceDay,
  validUntil: salesPriceDay.nullable(),
};
const versionFields = {
  draftId: uuid,
  archived: z.boolean(),
  reason: text(300),
};

export const salesPricingDraftKind = z.enum([
  "derivation",
  "customerDiscountGroup",
  "articleDiscountGroup",
  "customerDiscountMembership",
  "articleDiscountMembership",
  "matrix",
]);

const group = { code, name: text(160) };
const validInterval = ({
  validFrom,
  validUntil,
}: {
  validFrom: string;
  validUntil: string | null;
}) => validUntil === null || validFrom <= validUntil;

export const salesPricingDraftDerivation = z
  .strictObject({
    kind: z.literal("derivation"),
    listId: uuid,
    referenceListId: uuid,
    ...validity,
    adjustment: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("percent"),
        basisPoints: z
          .int()
          .min(-9_999)
          .max(1_000_000)
          .refine((value) => value !== 0),
      }),
      z.strictObject({
        type: z.literal("fixed"),
        net: z
          .string()
          .regex(/^-?\d{1,10}(?:\.\d{1,6})?$/)
          .refine((value) => /[1-9]/.test(value)),
      }),
    ]),
  })
  .refine(validInterval, { path: ["validUntil"] });

export const salesPricingDraftDiscount = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("percent"),
    basisPoints: z.int().min(0).max(9_999),
  }),
  z.strictObject({ type: z.literal("fixed"), net: salesPriceDecimal }),
]);

export const salesPricingDraftMatrix = z
  .strictObject({
    kind: z.literal("matrix"),
    customerGroupId: uuid,
    articleGroupId: uuid,
    currency: salesPriceCurrency,
    unitCode,
    ...validity,
    priority: z.int().min(-10_000).max(10_000),
    combinable: z.boolean(),
    discount: salesPricingDraftDiscount,
  })
  .refine(validInterval, { path: ["validUntil"] });

export const salesPricingDraftValue = z.discriminatedUnion("kind", [
  salesPricingDraftDerivation,
  z.strictObject({ kind: z.literal("customerDiscountGroup"), ...group }),
  z.strictObject({ kind: z.literal("articleDiscountGroup"), ...group }),
  z.strictObject({
    kind: z.literal("customerDiscountMembership"),
    customerId: uuid,
    groupId: uuid,
  }),
  z.strictObject({
    kind: z.literal("articleDiscountMembership"),
    articleId: uuid,
    groupId: uuid,
  }),
  salesPricingDraftMatrix,
]);

export const salesPricingDraftInput = z.strictObject({
  ...versionFields,
  expectedVersion: version.nullable(),
  requestId: uuid,
  value: salesPricingDraftValue,
});
export const salesPricingDraftRevision = z.strictObject({
  ...versionFields,
  id: uuid,
  version,
  recordedBy: z.string().min(1),
  recordedAt: z.iso.datetime(),
  value: salesPricingDraftValue,
  labels: z
    .strictObject({
      list: z.string().optional(),
      referenceList: z.string().optional(),
      customer: z.string().optional(),
      article: z.string().optional(),
      customerGroup: z.string().optional(),
      articleGroup: z.string().optional(),
    })
    .optional(),
});
export const salesPricingDraftHistoryQuery = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number)
    .optional(),
  pageSize: z
    .string()
    .regex(/^[1-9]\d?$/)
    .transform(Number)
    .optional(),
});
export const salesPricingDraftQuery = salesPricingDraftHistoryQuery.extend({
  kind: salesPricingDraftKind.optional(),
  subjectId: uuid.optional(),
  q: z.string().trim().min(1).max(120).optional(),
  archived: z.enum(["true", "false", "all"]).optional(),
});
export const salesPricingDraftPage = z.strictObject({
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
  items: z.array(salesPricingDraftRevision),
});

export type SalesPricingDraftInput = z.output<typeof salesPricingDraftInput>;
export type SalesPricingDraftRevision = z.output<
  typeof salesPricingDraftRevision
>;
export type SalesPricingDraftValue = z.output<typeof salesPricingDraftValue>;
export type SalesPricingDraftKind = z.output<typeof salesPricingDraftKind>;

export type SalesPricingDraftPage = z.output<typeof salesPricingDraftPage>;
