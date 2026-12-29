import { z } from "zod";

export const shipmentCommerceChannel = z.string().trim().min(1).max(128);

const time = z.iso.datetime();
const revision = z.string().regex(/^[0-9a-f]{64}$/);

export const shipmentCommerceEligibility = z.strictObject({
  version: z.literal(1),
  shipmentId: z.uuid(),
  asOf: time,
  revision,
  local: z.strictObject({
    // This is the native product/transport check, not a carrier booking result.
    decision: z.enum(["allowed", "blocked", "incomplete"]),
    reasonCodes: z.array(z.string()),
  }),
  channel: z.discriminatedUnion("status", [
    z.strictObject({
      status: z.literal("unsupported"),
      reasonCode: z.enum(["CHANNEL_REQUIRED", "CHANNEL_INTEGRATION_UNSUPPORTED"]),
      mapping: z.literal("unsupported"),
    }),
    z.strictObject({ status: z.literal("internal"), reasonCode: z.literal("INTERNAL_ORDER"), mapping: z.literal("not_applicable") }),
    z.strictObject({ status: z.literal("mapped"), reasonCode: z.string(), mapping: z.literal("approved"), ruleScope: z.enum(["channel", "project", "base"]).optional() }),
    z.strictObject({ status: z.literal("blocked"), reasonCode: z.string(), mapping: z.enum(["approved", "unavailable"]) }),
  ]),
});

export const shipmentCommerceList = z.strictObject({
  version: z.literal(1),
  asOf: time,
  items: z.array(
    z.strictObject({
      shipmentId: z.uuid(),
      direction: z.enum(["outbound", "return"]),
      status: z.string(),
      bookingState: z.string(),
      createdAt: time,
      lastEventAt: time.nullable(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
});

export type ShipmentCommerceEligibility = z.infer<
  typeof shipmentCommerceEligibility
>;
export type ShipmentCommerceList = z.infer<typeof shipmentCommerceList>;
