import { z } from "zod";
import { compareSalesQuantities } from "../../module-contracts/src/sales-quantities.ts";
import { reservationBindingView } from "./sales-reservation-lifecycle.ts";
import { salesQuantityValue } from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const stockQuantity = z.int().min(0).max(2_147_483_647);
const reserveVersion = z.string().regex(/^[0-9a-f]{64}$/u);

export const salesReservationTarget = salesQuantityValue.refine(
  (quantity) => compareSalesQuantities(quantity, 1_000_000) <= 0,
  { message: "The target cannot exceed 1000000", abort: true },
);

export const salesOrderReservationInput = z.strictObject({
  externalKey: uuid,
  lineId: uuid,
  version: reserveVersion,
  quantity: salesReservationTarget,
});

export const salesOrderReservationKey = uuid;

const stock = z.strictObject({
  itemId: uuid,
  sku: z.string(),
  location: z.string(),
  unit: z.string(),
  onHand: stockQuantity,
  reserved: stockQuantity,
  available: stockQuantity,
  quantityPerSet: stockQuantity.min(1).optional(),
});

export const salesOrderReservationsView = z.strictObject({
  canWrite: z.boolean(),
  lifecycle: z.array(reservationBindingView).optional(),
  lines: z
    .array(
      z.strictObject({
        lineId: uuid,
        description: z.string(),
        unit: z.string().optional(),
        version: reserveVersion,
        open: salesQuantityValue,
        bound: salesQuantityValue,
        consumed: salesQuantityValue,
        positions: z.array(stock).min(1),
      }),
    )
    .max(100),
});

export const salesOrderReservationReceiptView = z.strictObject({
  orderId: uuid,
  lineId: uuid,
  externalKey: uuid,
  createdAt: z.iso.datetime(),
  before: salesQuantityValue,
  target: salesQuantityValue,
  consumed: salesQuantityValue,
  positions: z
    .array(
      z.strictObject({
        itemId: uuid,
        reservedDelta: z.int().min(-2_147_483_647).max(2_147_483_647),
      }),
    )
    .min(1),
});

export const salesOrderReservationRequestView = z.strictObject({
  receipt: salesOrderReservationReceiptView.nullable(),
});

export type SalesOrderReservationInput = z.output<
  typeof salesOrderReservationInput
>;
export type SalesOrderReservations = z.output<
  typeof salesOrderReservationsView
>;
export type SalesOrderReservationLine = SalesOrderReservations["lines"][number];
export type SalesOrderReservationReceipt = z.output<
  typeof salesOrderReservationReceiptView
>;
export type SalesOrderReservationRequest = z.output<
  typeof salesOrderReservationRequestView
>;
