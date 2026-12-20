import { paymentInstallments } from "./payment-conditions.ts";
import { z } from "zod";
import {
  deliveryTermRevision,
  deliveryTermSnapshot,
} from "./purchasing-delivery-terms.ts";
import {
  supplierDocumentSelection,
  supplierDocumentSnapshotSchema,
} from "./purchasing-supplier-document.ts";
import {
  effectivePriceQuery,
  purchaseQuantity as quantity,
  sourcePrice,
  uuid,
} from "./purchasing.ts";

const currency = effectivePriceQuery.shape.currency;
const unitCode = effectivePriceQuery.shape.unitCode;
const version = z.int().positive().max(2_147_483_647);
const dateString = z.iso.date();
const draftLineInput = z.strictObject({
  sourceId: uuid,
  expectedSourceVersion: version,
  expectedPriceId: uuid,
  unitCode,
  quantity,
});

export const createOrderDraft = z
  .strictObject({
    requestId: uuid,
    supplierId: uuid,
    planningWarehouseId: uuid.optional(),
    currency: currency.optional(),
    expectedDefaultCurrency: currency.optional(),
    priceOn: dateString,
    requestedDeliveryOn: dateString.optional(),
    paymentTermId: uuid.nullable().optional(),
    expectedDefaultPaymentTermId: uuid.nullable().optional(),
    paymentMethodId: uuid.nullable().optional(),
    expectedDefaultPaymentMethodId: uuid.nullable().optional(),
    language: z.string().trim().min(2).max(64).optional(),
    supplierDocument: supplierDocumentSelection.optional(),
    deliveryTermId: uuid.nullable().optional(),
    expectedDeliveryTerm: deliveryTermRevision.nullable().optional(),
    lines: z.array(draftLineInput).min(1).max(20),
  })
  .refine(
    ({ lines }) =>
      new Set(lines.map(({ sourceId }) => sourceId)).size === lines.length,
  )
  .refine(
    ({ priceOn, requestedDeliveryOn }) =>
      !requestedDeliveryOn || requestedDeliveryOn >= priceOn,
  );

export const orderDraftQuery = z.strictObject({
  supplierId: uuid.optional(),
  articleId: uuid.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
});

const orderDraftSummary = z.strictObject({
  id: uuid,
  supplierId: uuid,
  supplierName: z.string(),
  currency,
  contentLanguage: z.string(),
  priceOn: dateString,
  requestedDeliveryOn: dateString.nullable(),
  createdAt: z.iso.datetime(),
});

const paymentTermSnapshot = z.strictObject({
  supplierVersion: version.optional(),
  id: uuid,
  name: z.string(),
  version,
  dueDays: z.number().int(),
  installments: paymentInstallments.optional(),
  discount: z
    .object({ days: z.number().int(), basisPoints: z.number().int() })
    .nullable(),
});

const paymentMethodSnapshot = z.strictObject({
  supplierVersion: version.optional(),
  id: uuid,
  code: z.string(),
  name: z.string(),
  version,
});

export const orderDraft = orderDraftSummary.extend({
  planningWarehouseId: uuid.optional(),
  defaultCurrencySupplierVersion: version.optional(),
  paymentTerm: paymentTermSnapshot.nullable(),
  paymentMethod: paymentMethodSnapshot.optional(),
  supplierDocument: supplierDocumentSnapshotSchema.optional(),
  deliveryTerm: deliveryTermSnapshot.optional(),
  lines: z.array(
    z.strictObject({
      id: uuid,
      position: z.int().positive(),
      sourceId: uuid,
      articleId: uuid,
      articleSku: z.string(),
      articleName: z.string(),
      supplierSku: z.string(),
      description: z.string().nullable(),
      quantity,
      price: sourcePrice,
    }),
  ),
});

export const orderDraftPage = z.strictObject({
  items: z.array(orderDraftSummary),
  total: z.number().int().nonnegative(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
