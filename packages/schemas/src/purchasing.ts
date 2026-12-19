import { z } from "zod";
import {
  sourceDropshippingPolicy,
  sourceDropshippingView,
} from "./purchasing-dropshipping.ts";

import { partnerIdentityKind } from "./partner-profile-picker.ts";

export const uuid = z.uuid();
const version = z.int().positive();
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes("\0"));
const search = z
  .string()
  .trim()
  .max(120)
  .refine((value) => !value.includes("\0"));
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(30);
const state = z.enum(["active", "archived"]);
const direction = z.enum(["asc", "desc"]);
export const supplierColumn = z.enum([
  "name",
  "number",
  "groupName",
  "active",
  "ownCustomerNumber",
]);
const groupCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);

export const supplierLegalForm = text(80).refine(
  (value) => !/\p{Cc}/u.test(value),
);
export const supplierWebsite = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s\x00-\x1f\x7f]+$/i)
  .pipe(z.url({ protocol: /^https?$/ }))
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.username === "" && url.password === "";
  });

const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3,4}$/);

export const leadTimeDays = z.int().min(0).max(2_147_483_647);

export const supplier = z.strictObject({
  id: uuid,
  partnerId: uuid,
  name: z.string(),
  blocked: z.boolean().optional(),
  number: z.int().positive(),
  formattedNumber: z.string().nullable().optional(),
  legacyNumber: z.string().nullable().optional(),
  groupId: uuid.nullable(),
  groupName: z.string().nullable(),
  ownCustomerNumber: z.string().nullable(),
  legalForm: z.string().nullable(),
  website: z.string().nullable(),
  defaultLeadTimeDays: leadTimeDays.nullable(),
  defaultPurchaseCurrency: currencyCode.nullable(),
  defaultPaymentTermId: uuid.nullable(),
  defaultPaymentMethodId: uuid.nullable(),
  active: z.boolean(),
  version,
});

export const supplierQuery = z.strictObject({
  q: search.optional(),
  partnerId: uuid.optional(),
  groupId: uuid.optional(),
  state: state.optional(),
  sort: supplierColumn.default("name"),
  direction: direction.default("asc"),
  page,
  pageSize,
});

export const group = z.strictObject({
  id: uuid,
  code: z.string(),
  name: z.string(),
  active: z.boolean(),
  version,
});

function directoryPage<Row extends z.ZodType>(row: Row) {
  return z.strictObject({
    items: z.array(row),
    total: z.int().nonnegative(),
    page: z.int().positive(),
    pageSize: z.int().positive(),
  });
}

export const supplierPage = directoryPage(supplier);
export const groupPage = directoryPage(group);
export const groupQuery = z.strictObject({ page, pageSize });
export const partnerQuery = z.strictObject({ q: search.default("") });
export const partnerPicker = z.strictObject({
  items: z.array(z.strictObject({ id: uuid, name: z.string() })),
});

const supplierFields = {
  groupId: uuid.nullable().optional(),
  ownCustomerNumber: text(80).nullable().optional(),
  legalForm: supplierLegalForm.nullable().optional(),
  website: supplierWebsite.nullable().optional(),
  defaultLeadTimeDays: leadTimeDays.nullable().optional(),
  defaultPurchaseCurrency: currencyCode.nullable().optional(),
  defaultPaymentTermId: uuid.nullable().optional(),
  defaultPaymentMethodId: uuid.nullable().optional(),
};

export const createSupplier = z.union([
  z.strictObject({ partnerId: uuid, ...supplierFields }),
  z.strictObject({
    partnerName: text(160),
    partnerKind: partnerIdentityKind.optional(),
    confirmDistinct: z.boolean().optional(),
    ...supplierFields,
  }),
]);

export const patchSupplier = z
  .strictObject({
    version,
    ...supplierFields,
    active: z.boolean().optional(),
  })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
  );

export const createGroup = z.strictObject({ code: groupCode, name: text(160) });
export const patchGroup = z
  .strictObject({
    version,
    name: text(160).optional(),
    active: z.boolean().optional(),
  })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
  );

export type Supplier = z.output<typeof supplier>;
export type SupplierGroup = z.output<typeof group>;

export const articleReference = z.strictObject({
  id: uuid,
  sku: z.string(),
  name: z.string(),
  baseUnitCode: z.string().nullable(),
});
export const articleReferencePage = directoryPage(articleReference);
export const articleReferenceQuery = z.strictObject({
  q: search.optional(),
  page,
  pageSize,
});

const unitCode = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const ratioPart = z.string().regex(/^[1-9][0-9]{0,17}$/);
const sourcePackagingUnit = z.strictObject({
  unitCode: unitCode,
  baseUnitCode: unitCode,
  numerator: ratioPart,
  denominator: ratioPart,
  label: z.string(),
});
export const sourcePackagingOptions = z.strictObject({
  items: z.array(sourcePackagingUnit),
});
export type SourcePackagingUnit = z.output<typeof sourcePackagingUnit>;

export const source = z.strictObject({
  id: uuid,
  supplierId: uuid,
  article: articleReference,
  supplierSku: z.string(),
  supplierLabel: z.string().nullable(),
  leadTimeDays: leadTimeDays.nullable(),
  productUrl: supplierWebsite.nullable(),
  packagingUnitCode: unitCode.optional(),
  packagingUnit: sourcePackagingUnit.nullable().optional(),
  dropshipping: sourceDropshippingView.optional(),
  active: z.boolean(),
  preferred: z.boolean(),
  version,
});
export const sourcePage = directoryPage(source);
export const articleSourcingPage = directoryPage(
  source.extend({
    supplierName: z.string(),
    supplierActive: z.boolean(),
    supplierLeadTimeDays: leadTimeDays.nullable(),
  }),
).extend({
  preferredSourceId: uuid.nullable(),
});
export const sourceQuery = z.strictObject({ page, pageSize });
export const createSource = z.strictObject({
  articleId: uuid,
  supplierSku: text(160),
  supplierLabel: text(240).nullable().optional(),
  leadTimeDays: leadTimeDays.nullable().optional(),
  productUrl: supplierWebsite.nullable().optional(),
  packagingUnitCode: unitCode.nullable().optional(),
  dropshipping: sourceDropshippingPolicy.optional(),
});
export const patchSource = z
  .strictObject({
    version,
    supplierSku: text(160).optional(),
    supplierLabel: text(240).nullable().optional(),
    leadTimeDays: leadTimeDays.nullable().optional(),
    productUrl: supplierWebsite.nullable().optional(),
    packagingUnitCode: unitCode.nullable().optional(),
    dropshipping: sourceDropshippingPolicy.optional(),
    active: z.boolean().optional(),
    preference: z
      .discriminatedUnion("preferred", [
        z.strictObject({
          preferred: z.literal(true),
          expectedPreferredId: uuid.nullable(),
        }),
        z.strictObject({ preferred: z.literal(false) }),
      ])
      .optional(),
  })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
  )
  .refine(
    ({ active, preference }) =>
      active !== false || preference?.preferred !== true,
  );
export type SupplierSource = z.output<typeof source>;
export type ArticleSourcingPage = z.output<typeof articleSourcingPage>;
export type PurchasingArticle = z.output<typeof articleReference>;

const priceDate = z.iso.date().refine((value) => !value.startsWith("0000-"));
const netDecimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(?:\.\d{1,6})?$/);
const quantityPattern = /^\d{1,12}(?:\.\d{1,6})?$/;
export const purchaseQuantity = z
  .string()
  .regex(quantityPattern)
  .refine((value) => /[1-9]/.test(value));

function quantityKey(value: string) {
  const [whole = "", fraction = ""] = value.split(".");
  return whole.padStart(12, "0") + fraction.padEnd(6, "0");
}

const orderedTierThresholds = (tiers: { minQuantity: string }[]) =>
  tiers.every(
    ({ minQuantity }, index) =>
      index === 0 ||
      quantityKey(tiers[index - 1]!.minQuantity) < quantityKey(minQuantity),
  );

const discountBasisPoints = z.int().min(1).max(10_000);

export const sourcePriceConditions = z
  .strictObject({
    minOrderQuantity: purchaseQuantity.optional(),
    orderMultiple: purchaseQuantity.optional(),
    tiers: z
      .array(z.strictObject({ minQuantity: purchaseQuantity, net: netDecimal }))
      .min(1)
      .max(20)
      .refine(
        orderedTierThresholds,
        "Tier thresholds must be strictly increasing",
      )
      .optional(),
    discountTiers: z
      .array(
        z.strictObject({
          minQuantity: purchaseQuantity,
          basisPoints: discountBasisPoints,
        }),
      )
      .min(1)
      .max(20)
      .refine(
        orderedTierThresholds,
        "Discount tier thresholds must be strictly increasing",
      )
      .optional(),
  })
  .refine(
    ({ minOrderQuantity, orderMultiple, tiers, discountTiers }) =>
      Boolean(minOrderQuantity || orderMultiple || tiers || discountTiers),
    "Enter at least one price condition",
  );
export const purchasePriceUnit = z.strictObject({
  unitCode,
  baseUnitCode: unitCode,
  numerator: ratioPart,
  denominator: ratioPart,
});
export const priceOptions = z.strictObject({
  defaultPurchaseCurrency: currencyCode.nullable(),
  currencies: z.array(currencyCode),
  units: z.array(purchasePriceUnit),
});
export const sourcePrice = purchasePriceUnit.extend({
  id: uuid,
  sourceVersion: version,
  currency: currencyCode,
  net: netDecimal,
  validFrom: priceDate,
  validUntil: priceDate.optional(),
  conditions: sourcePriceConditions.optional(),
  appliedTierMinimum: purchaseQuantity.optional(),
  appliedDiscountBasisPoints: discountBasisPoints.optional(),
  appliedDiscountMinimum: purchaseQuantity.optional(),
  createdAt: z.iso.datetime(),
});
export const sourcePriceStatus = z.enum(["current", "historical", "future"]);
export const sourcePriceHistoryQuery = sourceQuery.extend({
  currency: currencyCode.optional(),
  unitCode: unitCode.optional(),
  asOf: priceDate.optional(),
  status: sourcePriceStatus.optional(),
}).refine(({ status, asOf }) => !status || Boolean(asOf), {
  path: ["asOf"],
  message: "A reference date is required when filtering by status",
});
export const sourcePriceHistoryItem = sourcePrice.extend({
  status: sourcePriceStatus.optional(),
  priceList: z.strictObject({
    id: uuid,
    code: z.string(),
    name: z.string(),
    revision: version,
  }).optional(),
  actorId: z.string().optional(),
  reason: z.string().optional(),
});
export const sourcePricePage = directoryPage(sourcePriceHistoryItem).extend({
  sourceVersion: version,
});
export const effectiveSourcePrice = z.strictObject({
  price: sourcePrice.nullable(),
});
export const effectivePriceQuery = z.strictObject({
  currency: currencyCode,
  unitCode,
  asOf: priceDate,
  quantity: purchaseQuantity.optional(),
});
const sourcePriceInput = z.strictObject({
  version,
  currency: currencyCode,
  unitCode,
  net: netDecimal,
  validFrom: priceDate,
  validUntil: priceDate.optional(),
  conditions: sourcePriceConditions.optional(),
  requestId: uuid.toLowerCase().optional(),
  reason: text(300).refine((value) => !/\p{Cc}/u.test(value)).optional(),
});
const validSourcePriceWindow = ({ validFrom, validUntil }: {
  validFrom: string;
  validUntil?: string;
}) => validUntil === undefined || validFrom <= validUntil;
const sourcePriceWindowError = {
  path: ["validUntil"],
  message: "The end date must follow or equal the start date",
};
export const createSourcePrice = sourcePriceInput
  .refine(validSourcePriceWindow, sourcePriceWindowError)
  .refine(({ requestId, reason }) => !requestId || Boolean(reason), {
    path: ["reason"],
    message: "A reason is required for a replayable publication",
  });
export const initialSourcePrice = sourcePriceInput
  .omit({ version: true })
  .required({ requestId: true, reason: true })
  .refine(validSourcePriceWindow, sourcePriceWindowError);
export const createArticleSupplierSource = createSource.extend({
  initialPrice: initialSourcePrice.optional(),
  preferred: z.strictObject({ expectedPreferredId: uuid.nullable() }).optional(),
});
export type SourcePrice = z.output<typeof sourcePrice>;
export type PurchasePriceUnit = z.output<typeof purchasePriceUnit>;
