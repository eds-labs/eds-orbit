import { z } from "zod";
import { salesQuantityValue } from "./sales-line.ts";

const displayName = z.string().trim().min(1).max(100);
const dateTime = z.iso.datetime({ offset: true });
export const reservationPayment = z.enum(["unpaid", "partial", "paid", "unknown"]);
export const reservationOrigin = z.enum(["native", "commerce"]);
export const reservationCriteria = z.strictObject({
  paymentMethodId: z.uuid().optional(),
  payment: reservationPayment.optional(),
  orderStatus: z.enum(["open", "closed"]).optional(),
  customerGroupId: z.uuid().optional(),
  origin: reservationOrigin.optional(),
});
export const reservationPolicyDefinition = z.strictObject({
  name: displayName,
  match: reservationCriteria,
  mode: z.enum(["never", "duration", "manual"]),
  hours: z.int().min(1).max(24 * 365).optional(),
  noticeLeadHours: z.int().min(1).max(24 * 30).optional(),
}).superRefine((rule, ctx) => {
  if ((rule.mode === "duration") !== (rule.hours !== undefined))
    ctx.addIssue({ code: "custom", path: ["hours"], message: "Invalid duration" });
  if (rule.noticeLeadHours !== undefined &&
      (rule.mode === "never" || (rule.hours !== undefined && rule.noticeLeadHours >= rule.hours)))
    ctx.addIssue({ code: "custom", path: ["noticeLeadHours"], message: "Invalid reminder lead time" });
});
export const reservationPolicyInput = z.strictObject({
  ruleId: z.uuid().optional(),
  revision: z.int().nonnegative(),
  active: z.boolean(),
  priority: z.int().min(1).max(1_000_000),
  definition: reservationPolicyDefinition,
});
export const reservationPolicyView = z.object({
  ruleId: z.uuid(),
  revision: z.int().positive(),
  active: z.boolean(),
  priority: z.int().positive(),
  definition: reservationPolicyDefinition,
});
export const reservationAutomationInput = z.strictObject({
  enabled: z.boolean(),
  version: z.int().nonnegative(),
  resumeOverdue: z.boolean().optional(),
});
export const reservationAutomationView = z.object({
  enabled: z.boolean(),
  version: z.int().nonnegative(),
  overdue: z.int().nonnegative(),
  rules: z.array(reservationPolicyView),
});
export const reservationPolicySimulation = z.strictObject({
  facts: reservationCriteria,
  reservedAt: dateTime,
});
export const reservationPolicyResult = z.object({
  policy: reservationPolicyView.nullable(),
  expiresAt: dateTime.nullable(),
});
export const reservationLifecycleActionInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("deadline"),
    requestId: z.uuid(),
    version: z.int().positive(),
    expiresAt: dateTime.nullable(),
    confirmShorter: z.boolean().optional(),
    reason: z.string().trim().min(1).max(240),
  }),
  z.strictObject({
    action: z.literal("reallocate"),
    requestId: z.uuid(),
    version: z.int().positive(),
    reason: z.string().trim().min(1).max(240),
  }),
]);
export const reservationSummaryView = z.object({
  nextExpiry: z.iso.datetime().nullable(),
  expired: z.boolean(),
  protected: z.boolean(),
});
export const reservationBindingView = z.object({
  id: z.uuid(),
  lineId: z.uuid(),
  quantity: salesQuantityValue,
  expiredQuantity: salesQuantityValue,
  reservedAt: dateTime,
  expiresAt: dateTime.nullable(),
  status: z.enum(["active", "spent", "expired", "clarification"]),
  reason: z.string().nullable(),
  rule: z.object({ name: displayName, revision: z.int().positive() }).nullable(),
  waitingForSignal: z.boolean(),
  version: z.int().positive(),
});

export type ReservationBindingView = z.infer<typeof reservationBindingView>;
export type ReservationFacts = z.infer<typeof reservationCriteria>;
export type ReservationPayment = z.infer<typeof reservationPayment>;
