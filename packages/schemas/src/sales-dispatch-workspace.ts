import { z } from "zod";
import { SALES_DELIVERY_BATCH_LIMIT } from "./sales-delivery-batch.ts";
import { salesShippingMethod } from "./sales-delivery-details.ts";
import { salesQuantityValue } from "./sales-line.ts";
import { salesShippingReadinessReason } from "./sales-shipping-readiness.ts";

const uuid = z.uuid().toLowerCase();
const day = z.iso.date();

export const salesDispatchStatus = z.enum([
  "ready",
  "partial",
  "blocked",
  "processing",
  "shipped",
]);

export const salesDispatchQuery = z
  .strictObject({
    q: z.string().trim().min(1).max(120).optional(),
    status: z.union([z.literal("open"), salesDispatchStatus]).default("open"),
    from: day.optional(),
    to: day.optional(),
    shippingMethodId: uuid.optional(),
    cursor: z
      .string()
      .max(47)
      .regex(/^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|~):[0-9a-f-]{36}$/u)
      .optional(),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine(({ from, to }) => !from || !to || from <= to, {
    message: "Invalid delivery date range",
  });

const reasons = z.array(salesShippingReadinessReason).max(20);

export const salesDispatchRow = z.strictObject({
  orderId: uuid,
  orderReference: z.string(),
  customerName: z.string(),
  deliveryDate: day.optional(),
  shippingMethod: salesShippingMethod.optional(),
  status: salesDispatchStatus,
  reasons,
  readiness: z.enum(["ready", "partial", "blocked", "picking"]).optional(),
  activePick: z.boolean(),
  shipmentState: z.enum(["none", "pending", "partial", "shipped", "unknown"]),
  deliveryCount: z.int().nonnegative(),
});

export const salesDispatchPage = z.strictObject({
  items: z.array(salesDispatchRow).max(50),
  nextCursor: z.string().nullable(),
});

export const salesDispatchDetail = z.strictObject({
  row: salesDispatchRow,
  pickId: uuid.optional(),
  canBookDelivery: z.boolean(),
  lines: z.array(
    z.strictObject({
      lineId: uuid,
      description: z.string(),
      unit: z.string().optional(),
      outstanding: salesQuantityValue,
      reserved: salesQuantityValue,
      ready: salesQuantityValue,
      picked: salesQuantityValue.optional(),
      delivered: salesQuantityValue,
      shipped: salesQuantityValue.nullable(),
      shippedBase: z
        .strictObject({
          quantity: z.int().nonnegative(),
          unit: z.string().optional(),
        })
        .optional(),
    }),
  ),
  deliveries: z.array(
    z.strictObject({
      id: uuid,
      reference: z.string(),
      deliveredOn: day,
      shipments: z.array(
        z.strictObject({
          id: uuid,
          status: z.enum([
            "pending",
            "label_created",
            "in_transit",
            "out_for_delivery",
            "delivered",
            "unknown",
          ]),
        }),
      ),
    }),
  ),
});

export const salesDispatchEligibilityInput = z.strictObject({
  orderIds: z
    .array(uuid)
    .min(1)
    .max(SALES_DELIVERY_BATCH_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length, "Duplicate orders"),
});

export const salesDispatchEligibility = z.strictObject({
  items: z
    .array(
      z.strictObject({
        orderId: uuid,
        reference: z.string().optional(),
        action: z.enum([
          "book",
          "continue-pick",
          "shipment",
          "blocked",
          "unavailable",
        ]),
        reasons,
      }),
    )
    .max(SALES_DELIVERY_BATCH_LIMIT),
  remainingOrderIds: z.array(uuid).max(SALES_DELIVERY_BATCH_LIMIT).optional(),
});

export type SalesDispatchStatus = z.output<typeof salesDispatchStatus>;
export type SalesDispatchRow = z.output<typeof salesDispatchRow>;
export type SalesDispatchPage = z.output<typeof salesDispatchPage>;
export type SalesDispatchDetail = z.output<typeof salesDispatchDetail>;
export type SalesDispatchEligibility = z.output<
  typeof salesDispatchEligibility
>;
