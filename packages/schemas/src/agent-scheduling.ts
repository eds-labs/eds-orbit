import { z } from "zod";
import { agentDelivery } from "./agent-delivery.ts";

export const agentSlotState = z.enum(["queued", "recovered", "blocked", "missed", "skipped"]);
export const agentSchedulingStatus = z.strictObject({
  state: z.enum(["ready", "disabled", "blocked", "paused", "degraded", "unknown"]),
  reasonCode: z.string().nullable(),
  timeZone: z.string(),
  nextSlotAt: z.iso.datetime().nullable(),
  overdueSince: z.iso.datetime().nullable(),
  lastSuccessfulSweepAt: z.iso.datetime().nullable(),
});

export const agentSchedulingQuery = z.strictObject({
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(25).default(20),
});

export const agentSchedulingView = z.strictObject({
  lifecycle: z.enum(["draft", "active", "paused", "disabled", "budget_exhausted"]),
  scheduling: agentSchedulingStatus,
  lastPlannedAt: z.iso.datetime().nullable(),
  lastCreatedAt: z.iso.datetime().nullable(),
  lastStartedAt: z.iso.datetime().nullable(),
  lastSucceededAt: z.iso.datetime().nullable(),
  lastDeliveredAt: z.iso.datetime().nullable().optional(),
  latestDelivery: agentDelivery.nullable().optional(),
  testCapacity: z.strictObject({
    used: z.int().nonnegative(),
    max: z.int().positive(),
    reserved: z.int().nonnegative(),
    remaining: z.int().nonnegative(),
    resetsAt: z.iso.datetime(),
  }).optional(),
  latestWorkOrderStatus: z.string().nullable(),
  operations: z.strictObject({
    workDueAt: z.iso.datetime(),
    schedulerLagSeconds: z.int().nonnegative().nullable(),
    outboxLast24h: z.strictObject({
      pending: z.int().nonnegative(),
      dispatched: z.int().nonnegative(),
    }),
  }),
  counts: z.strictObject({
    queued: z.int().nonnegative(),
    recovered: z.int().nonnegative(),
    missed: z.int().nonnegative(),
    blocked: z.int().nonnegative(),
    skipped: z.int().nonnegative(),
  }),
  items: z.array(z.strictObject({
    plannedAt: z.iso.datetime(),
    timeZone: z.string(),
    activationVersion: z.int().positive(),
    state: agentSlotState,
    reasonCode: z.string().nullable(),
    observedAt: z.iso.datetime(),
    workOrderId: z.uuid().nullable(),
    nextRetryAt: z.iso.datetime().nullable(),
  })),
  nextCursor: z.iso.datetime().nullable(),
});

export type AgentSchedulingStatus = z.infer<typeof agentSchedulingStatus>;
export type AgentSchedulingView = z.infer<typeof agentSchedulingView>;
