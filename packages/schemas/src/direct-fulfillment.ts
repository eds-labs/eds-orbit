import { z } from "zod";
import {
  saleTransportContext,
  shippingAddress,
  trackingInput,
} from "./customer-shipping.ts";
import { dropshippingCountry } from "./purchasing-dropshipping.ts";
import { sourcePrice } from "./purchasing.ts";
import { dropshippingFee } from "./purchasing-dropshipping-fee.ts";
import { supplierFreight } from "./purchasing-freight.ts";
import {
  purchaseOrderAmounts,
  purchaseOrderReleasePreview,
  supplierOrderMinimum,
} from "./purchasing-order-minimum.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive();
const country = dropshippingCountry;
const timestamp = z.iso.datetime({ offset: true });
const deliveryAddress = shippingAddress.extend({ country });
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3,4}$/);
const positionedSource = z.strictObject({ lineId: uuid, sourceId: uuid });
const previewToken = z.string().regex(/^[a-f0-9]{64}$/);

export const directOrderLines = z
  .array(
    z.strictObject({
      lineId: uuid,
      articleId: uuid,
      quantity: z.int().positive().max(1_000_000),
    }),
  )
  .min(1)
  .max(100);

export const requestDirectFulfillment = z.strictObject({
  requestId: uuid,
  expectedVersion: version,
  address: deliveryAddress,
});
const transition = z.strictObject({ expectedVersion: version });
export const releaseDirectFulfillment = transition.extend({
  supplierId: uuid,
  expectedSupplierVersion: version.max(2_147_483_647).optional(),
  expectedPreviewToken: previewToken.optional(),
  currency,
  lines: z
    .array(positionedSource)
    .min(1)
    .max(100)
    .refine(
      (rows) => new Set(rows.map(({ lineId }) => lineId)).size === rows.length,
      "Duplicate order lines",
    ),
});

export const cancelDirectFulfillment = transition.extend({
  confirmedSupplierNotShipping: z.literal(true),
});

export const dispatchDirectFulfillment = transition.extend({
  occurredAt: timestamp,
  trackingNumber: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u),
  carrier: saleTransportContext.shape.carrier,
  service: saleTransportContext.shape.service,
  transport: saleTransportContext
    .omit({ carrier: true, service: true })
    .optional(),
});

export const directTrackingInput = trackingInput.extend({
  externalKey: uuid,
  state: z.enum(["in_transit", "out_for_delivery", "delivered"]),
});

export const directPurchaseAmounts = purchaseOrderAmounts.extend({
  fee: dropshippingFee.nullable(),
});
export const directPurchaseReleasePreview = purchaseOrderReleasePreview.extend({
  fee: dropshippingFee.nullable(),
  previewToken,
});
export type DirectPurchaseReleasePreview = z.output<
  typeof directPurchaseReleasePreview
>;

export const directQuote = z.strictObject({
  supplierId: uuid,
  supplierName: z.string(),
  supplierVersion: version,
  currency,
  asOf: z.iso.date(),
  amounts: directPurchaseAmounts.optional(),
  lines: z
    .array(
      directOrderLines.element.extend({
        sourceId: uuid,
        sourceVersion: version,
        supplierSku: z.string(),
        unitCode: z.string(),
        price: sourcePrice,
      }),
    )
    .min(1)
    .max(100),
});

export const directState = z.enum([
  "requested",
  "released",
  "dispatched",
  "cancelled",
]);
export const directSummary = z.strictObject({
  id: uuid,
  salesOrderId: uuid,
  state: directState,
  version,
  country,
  createdAt: z.iso.datetime(),
  deliveryId: uuid.nullable(),
  shipmentId: uuid.nullable(),
  tracking: z
    .strictObject({
      number: z.string(),
      carrier: z.string(),
      state: z.string(),
      lastEventAt: z.iso.datetime().nullable(),
    })
    .nullable(),
});
const directRequestBlockReason = z.enum([
  "already_claimed",
  "not_released",
  "order_closed",
  "warehouse_touched",
  "mixed_order",
  "destination_required",
  "module_unavailable",
  "permission_required",
  "procurement_handoff",
]);

export const directSalesRequestContext = z.strictObject({
  expectedVersion: version,
  country: country.nullable(),
  address: deliveryAddress.nullable(),
  canRequest: z.boolean(),
  blockReason: directRequestBlockReason.nullable(),
});

export const directSalesView = z.strictObject({
  fulfillment: directSummary.nullable(),
  requestContext: directSalesRequestContext.optional(),
});
export const directReleasedQuote = z.strictObject({
  at: timestamp,
  quote: directQuote,
});
export const directPurchasingRow = directSummary.extend({
  lines: directOrderLines,
});
export const directPurchasingDetail = directPurchasingRow.extend({
  released: directReleasedQuote.extend({ address: deliveryAddress }).nullable(),
});
export const directQueueQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export const directCandidateQuery = z.strictObject({
  afterSupplierId: uuid.optional(),
});
export const directCandidates = z.strictObject({
  suppliers: z.array(
    z.strictObject({
      supplierId: uuid,
      supplierName: z.string(),
      supplierVersion: version,
      fee: dropshippingFee.nullable(),
      minimumOrder: supplierOrderMinimum.nullable(),
      freight: supplierFreight.nullable(),
      lines: z.array(
        z.strictObject({
          lineId: uuid,
          sources: z.array(
            z.strictObject({ sourceId: uuid, supplierSku: z.string() }),
          ),
        }),
      ),
    }),
  ),
  nextAfterSupplierId: uuid.nullable(),
});
export const directPurchasingQueue = z.strictObject({
  items: z.array(directPurchasingRow),
  hasNextPage: z.boolean(),
});
export const directLogisticsQueue = z.strictObject({
  items: z.array(directSummary),
  hasNextPage: z.boolean(),
});

export type DirectFulfillmentSummary = z.output<typeof directSummary>;
export type DirectPurchasingDetail = z.output<typeof directPurchasingDetail>;
export type DirectPurchasingRow = z.output<typeof directPurchasingRow>;
export type DirectPurchasingQueue = z.output<typeof directPurchasingQueue>;
export type DirectLogisticsQueue = z.output<typeof directLogisticsQueue>;
export type DirectCandidates = z.output<typeof directCandidates>;
export type DirectSalesView = z.output<typeof directSalesView>;
export type DirectSalesRequestContext = z.output<
  typeof directSalesRequestContext
>;
