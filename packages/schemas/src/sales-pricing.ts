import { z } from "zod";

export const salesPriceCurrency = z.enum(["EUR", "USD", "GBP", "CHF", "USDC"]);
export const salesPriceDay = z.iso.date();
const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const listCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const unitCode = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);
export const salesPriceDecimal = z.string().regex(/^\d{1,10}(?:\.\d{1,6})?$/);
export const salesPositiveDecimal = salesPriceDecimal.refine(
  (value) => /[1-9]/.test(value),
  { message: "Must be positive" },
);
const basisPoints = z.int().min(1).max(9_999);
const priority = z.int().min(-10_000).max(10_000);
const positiveRatioPart = z.string().regex(/^[1-9]\d{0,17}$/);

function micros(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

function strictlyAscending(rows: { minimum: string }[]) {
  return rows.every(
    ({ minimum }, index) =>
      index === 0 || micros(rows[index - 1]!.minimum) < micros(minimum),
  );
}

const tiers = z
  .array(
    z.strictObject({
      minimum: salesPositiveDecimal,
      net: salesPositiveDecimal,
    }),
  )
  .max(20)
  .refine(strictlyAscending)
  .optional();
const quantityDiscounts = z
  .array(z.strictObject({ minimum: salesPositiveDecimal, basisPoints }))
  .max(20)
  .refine(strictlyAscending)
  .optional();

export const salesPriceRuleValue = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("price"),
    net: salesPositiveDecimal,
    tiers,
    quantityDiscounts,
    campaign: z.boolean(),
    combinable: z.boolean(),
    convert: z.boolean(),
    channelId: uuid.optional(),
    combineQuantityDiscount: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal("retail"),
    net: salesPositiveDecimal,
    convert: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("floor"),
    net: salesPositiveDecimal,
    convert: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("discount"),
    discount: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("percent"),
        basisPoints: z.int().min(0).max(9_999),
      }),
      z.strictObject({ type: z.literal("fixed"), net: salesPositiveDecimal }),
    ]),
  }),
  z.strictObject({ kind: z.literal("assignment"), exclusive: z.boolean() }),
]);

export const salesPriceRuleKind = z.enum([
  "price",
  "retail",
  "floor",
  "discount",
  "assignment",
]);
export const salesPriceRuleScope = z.enum([
  "list",
  "customer",
  "group",
  "standard",
]);

const validity = {
  validFrom: salesPriceDay,
  validUntil: salesPriceDay.nullable(),
  archived: z.boolean(),
};
const recordMeta = {
  id: uuid,
  version,
  recordedBy: z.string().min(1),
  recordedAt: z.iso.datetime(),
};

function validInterval({
  validFrom,
  validUntil,
}: {
  validFrom: string;
  validUntil: string | null;
}) {
  return validUntil === null || validFrom <= validUntil;
}

export const salesPriceListCandidate = z.strictObject({
  listId: uuid,
  code: listCode,
  name: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((value) => !/\p{Cc}/u.test(value)),
  currency: salesPriceCurrency,
  standard: z.boolean(),
  ...validity,
});
export const salesPriceListInput = salesPriceListCandidate
  .extend({
    expectedVersion: version.nullable(),
    requestId: uuid,
  })
  .refine(validInterval, { path: ["validUntil"] });
export const salesPriceListRevision =
  salesPriceListCandidate.extend(recordMeta);

const ruleFields = {
  ruleId: uuid,
  scope: salesPriceRuleScope,
  currency: salesPriceCurrency,
  articleId: uuid.nullable(),
  variantGroupId: uuid.optional(),
  unitCode: unitCode.nullable(),
  customerId: uuid.nullable(),
  groupId: uuid.nullable(),
  listId: uuid.nullable(),
  ...validity,
  priority,
  value: salesPriceRuleValue,
};

export const salesPriceRuleCandidate = z.strictObject(ruleFields);
export const salesPriceRuleInput = salesPriceRuleCandidate
  .extend({
    expectedVersion: version.nullable(),
    requestId: uuid,
  })
  .refine(validInterval, { path: ["validUntil"] });

export const salesPriceRuleRevision = salesPriceRuleCandidate.extend({
  ...recordMeta,
  kind: salesPriceRuleKind,
  unit: z
    .strictObject({
      baseUnit: unitCode,
      numerator: positiveRatioPart,
      denominator: positiveRatioPart,
    })
    .nullable(),
});

const pagination = {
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
};
const search = z.string().trim().min(1).max(120).optional();
export const salesPriceListQuery = z.strictObject({
  ...pagination,
  listId: uuid.optional(),
  q: search,
  currency: salesPriceCurrency.optional(),
  on: salesPriceDay.optional(),
  sort: z.enum(["code", "name", "currency"]).optional(),
  order: z.enum(["asc", "desc"]).optional(),
});
export const salesPriceRuleColumn = z.enum([
  "kind",
  "amount",
  "unit",
  "currency",
  "validFrom",
  "version",
]);
export const salesPriceRuleStatus = z.enum([
  "current",
  "future",
  "historical",
  "archived",
]);
export const salesPriceRuleQuery = z.strictObject({
  ...pagination,
  q: search,
  categoryId: uuid.optional(),
  itemGroupId: uuid.optional(),
  discountGroupId: uuid.optional(),
  channelId: uuid.optional(),
  unitCode: unitCode.optional(),
  status: salesPriceRuleStatus.optional(),
  recordedFrom: salesPriceDay.optional(),
  recordedUntil: salesPriceDay.optional(),
  kind: salesPriceRuleKind.optional(),
  articleId: uuid.optional(),
  variantGroupId: uuid.optional(),
  customerId: uuid.optional(),
  groupId: uuid.optional(),
  listId: uuid.optional(),
  currency: salesPriceCurrency.optional(),
  on: salesPriceDay.optional(),
  archived: z.enum(["true", "false"]).optional(),
  sort: salesPriceRuleColumn.optional(),
  order: z.enum(["asc", "desc"]).optional(),
});
export const salesPriceHistoryQuery = z.strictObject(pagination);

const pageFields = {
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
};
export const salesPriceListPage = z.strictObject({
  ...pageFields,
  items: z.array(salesPriceListRevision),
});
export const salesPriceRulePage = z.strictObject({
  ...pageFields,
  items: z.array(
    salesPriceRuleRevision.extend({
      article: z
        .strictObject({ sku: z.string(), name: z.string() })
        .nullable()
        .optional(),
      list: z
        .strictObject({
          code: z.string(),
          name: z.string(),
          archived: z.boolean(),
        })
        .nullable()
        .optional(),
    }),
  ),
});

export const salesPriceListPreview = z.strictObject({
  before: salesPriceListRevision.nullable(),
  candidate: salesPriceListCandidate,
});
export const salesPriceRulePreview = z.strictObject({
  before: salesPriceRuleRevision.nullable(),
  candidate: salesPriceRuleCandidate,
  unit: salesPriceRuleRevision.shape.unit,
});
export const salesPriceRuleBulkInput = z.strictObject({
  entries: z.array(salesPriceRuleInput).min(1).max(20),
});
export const salesPriceRuleBulkPublish = salesPriceRuleBulkInput.extend({
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export const salesPriceRuleBulkPreview = z.strictObject({
  entries: z.array(salesPriceRulePreview),
  previewHash: z.string(),
});
export const salesPriceRuleBulkResult = z.strictObject({
  items: z.array(salesPriceRuleRevision),
});

export type SalesPriceListInput = z.output<typeof salesPriceListInput>;
export type SalesPriceListRevision = z.output<typeof salesPriceListRevision>;
export type SalesPriceRuleInput = z.output<typeof salesPriceRuleInput>;
export type SalesPriceRuleRevision = z.output<typeof salesPriceRuleRevision>;
