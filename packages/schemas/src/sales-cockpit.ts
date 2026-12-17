import { z } from "zod";
import { salesQuantityValue } from "./sales-line.ts";

export const salesCockpitKinds = [
  "offer_follow_up",
  "order_clarification",
  "discount_approval",
  "delivery_available",
  "billing_open",
] as const;
export const salesCockpitTeams = ["sales", "warehouse", "finance"] as const;
export const salesCockpitSorts = ["priority", "due", "reference"] as const;
export const salesCockpitPriorities = ["urgent", "high", "normal"] as const;

export const salesCockpitQuery = z.strictObject({
  q: z.string().trim().max(160).optional(),
  kind: z.enum(salesCockpitKinds).optional(),
  team: z.enum(salesCockpitTeams).optional(),
  sort: z.enum(salesCockpitSorts).default("priority"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const count = z.int().nonnegative();
const uuid = z.uuid().toLowerCase();
export const salesCockpitTask = z.object({
  id: z.string().min(1),
  kind: z.enum(salesCockpitKinds),
  cause: z.enum([
    "offer_waiting",
    "draft_needs_release",
    "discount_approval_pending",
    "stock_shortage",
    "stock_available",
    "delivery_unbilled",
    "receivable_open",
    "receivable_partially_paid",
  ]),
  priority: z.enum(salesCockpitPriorities),
  reference: z.string(),
  subject: z.string().nullable(),
  customerName: z
    .string()
    .optional()
    .describe("Frozen Sales customer name for a positional stock task."),
  owner: z.object({
    team: z.enum(salesCockpitTeams),
    person: z.string().nullable(),
  }),
  dueOn: z.iso.date().nullable(),
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("allocate"), id: uuid, lineId: uuid }),
    z.object({ kind: z.literal("order"), id: uuid, lineId: uuid.optional() }),
    z.object({
      kind: z.enum(["offer", "finance_invoice", "invoice_draft"]),
      id: uuid,
    }),
  ]),
  quantity: z
    .object({ value: salesQuantityValue, unit: z.string().nullable() })
    .optional(),
});

export const salesCockpitView = z.object({
  items: z.array(salesCockpitTask).max(100),
  total: count,
  page: z.int().positive(),
  pageSize: z.int().positive(),
  counts: z
    .partialRecord(z.enum(salesCockpitKinds), count)
    .describe(
      "Authorized task counts matching the search and team filters before the task-kind filter and pagination.",
    ),
});

export type SalesCockpitKind = (typeof salesCockpitKinds)[number];
export type SalesCockpitTeam = (typeof salesCockpitTeams)[number];
export type SalesCockpitPriority = (typeof salesCockpitPriorities)[number];
export type SalesCockpit = z.output<typeof salesCockpitView>;
export type SalesCockpitTask = z.output<typeof salesCockpitTask>;
export type SalesCockpitQuery = z.output<typeof salesCockpitQuery>;
