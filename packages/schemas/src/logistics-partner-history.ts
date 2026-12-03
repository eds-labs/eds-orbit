import { z } from "zod";
import { trackingState } from "./customer-shipping.ts";

export const logisticsPartnerHistoryKind = z.enum(["shipment", "return"]);

const cursor = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

export const logisticsPartnerHistoryQuery = z
  .strictObject({
    kind: logisticsPartnerHistoryKind,
    limit: z.coerce.number().int().min(1).max(100).default(25),
    afterCreatedAt: z.iso.datetime().optional(),
    afterId: z.uuid().optional(),
  })
  .refine(
    ({ afterCreatedAt, afterId }) =>
      Boolean(afterCreatedAt) === Boolean(afterId),
  );

export const logisticsPartnerHistoryDetailQuery = z.strictObject({
  kind: logisticsPartnerHistoryKind,
});

const row = cursor.extend({ reference: z.string() });
const shipment = row.extend({
  kind: z.literal("shipment"),
  state: z.enum(["pending", ...trackingState.options]),
  bookingState: z.enum([
    "pending",
    "booking",
    "uncertain",
    "booked",
    "supplier_dispatched",
  ]),
  lastEventAt: z.iso.datetime().nullable(),
});
const returnCase = row.extend({
  kind: z.literal("return"),
  state: z.enum(["requested", "received"]),
  receivedAt: z.iso.datetime().nullable(),
});
const historyRecord = z.discriminatedUnion("kind", [shipment, returnCase]);

export const logisticsPartnerHistoryView = z.strictObject({
  items: z.array(historyRecord).max(100),
  next: cursor.nullable(),
});

export const logisticsPartnerHistoryDetailView = z.strictObject({
  record: historyRecord,
  origin: shipment.nullable(),
  tracking: z
    .array(
      z.strictObject({
        id: z.uuid(),
        state: trackingState,
        occurredAt: z.iso.datetime(),
      }),
    )
    .max(25),
  hasEarlierTracking: z.boolean(),
});

export type LogisticsPartnerHistory = z.output<
  typeof logisticsPartnerHistoryView
>;
export type LogisticsPartnerHistoryDetail = z.output<
  typeof logisticsPartnerHistoryDetailView
>;
export type LogisticsPartnerHistoryKind = z.output<
  typeof logisticsPartnerHistoryKind
>;
