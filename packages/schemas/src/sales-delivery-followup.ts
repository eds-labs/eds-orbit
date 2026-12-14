import { z } from "zod";
import { salesDeliveryPreviewInput } from "./sales-delivery-assistant.ts";

const positiveVersion = z.int().positive().max(2_147_483_647);

export const salesDeliveryFollowupRetry = z.strictObject({
  expectedAttempt: positiveVersion,
});

export const salesDeliveryFollowupView = z.strictObject({
  id: z.uuid(),
  eventId: z.uuid(),
  orderVersion: positiveVersion,
  ruleVersion: positiveVersion,
  attempt: positiveVersion,
  status: z.enum([
    "queued",
    "prepared",
    "retryable",
    "blocked",
    "stale",
    "unknown",
  ]),
  canRetry: z.boolean(),
  errorCode: z.string().min(1).max(160).optional(),
  draft: salesDeliveryPreviewInput.optional(),
  updatedAt: z.iso.datetime(),
});

export type SalesDeliveryFollowup = z.output<typeof salesDeliveryFollowupView>;
