import { z } from "zod";
import {
  createSourcePrice,
  sourcePrice,
  sourceQuery,
  uuid,
} from "./purchasing.ts";

const editionCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const revision = z.int().positive().max(2_147_483_647);
const { version, currency, validFrom, validUntil, unitCode, net, conditions } =
  createSourcePrice.shape;
const priceListLine = z.strictObject({
  sourceId: uuid.toLowerCase(),
  expectedSourceVersion: version,
  unitCode,
  net,
  conditions,
});

export const publishPriceListEdition = z
  .strictObject({
    requestId: uuid.toLowerCase(),
    code: editionCode,
    name: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .refine((value) => !/\p{Cc}/u.test(value)),
    expectedRevision: revision.nullable(),
    currency,
    validFrom,
    validUntil,
    entries: z.array(priceListLine).min(1).max(50),
  })
  .refine(
    ({ validFrom, validUntil }) =>
      validUntil === undefined || validFrom <= validUntil,
    { path: ["validUntil"], message: "Invalid price list validity interval" },
  )
  .refine(
    ({ entries }) =>
      new Set(entries.map(({ sourceId }) => sourceId)).size === entries.length,
    { path: ["entries"], message: "Price list sources must be unique" },
  );

export const priceListEditionQuery = sourceQuery.extend({
  code: editionCode.optional(),
});

const priceListEditionSummary = z.strictObject({
  id: uuid,
  supplierId: uuid,
  code: editionCode,
  name: z.string(),
  revision,
  currency,
  validFrom,
  validUntil: validFrom.nullable(),
  createdAt: z.iso.datetime(),
  entryCount: z.int().positive(),
});

export const priceListEditionPage = z.strictObject({
  items: z.array(priceListEditionSummary),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});

export const priceListEdition = priceListEditionSummary.extend({
  entries: z.array(
    z.strictObject({
      sourceId: uuid,
      articleId: uuid,
      supplierSku: z.string(),
      position: z.int().positive(),
      price: sourcePrice,
    }),
  ),
});

export type PriceListEdition = z.output<typeof priceListEdition>;
export type PriceListEditionPage = z.output<typeof priceListEditionPage>;
export type PublishPriceListEdition = z.output<typeof publishPriceListEdition>;
