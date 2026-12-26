import { z } from "zod";
import { businessOutcomeKinds } from "../../module-contracts/src/analytics-conversions.ts";
export {
  businessOutcomeKinds,
  type BusinessOutcomeKind,
} from "../../module-contracts/src/analytics-conversions.ts";

const uuid = z.uuid().transform((v) => v.toLowerCase());
export const goalCategories = [
  "custom",
  "registration",
  "download",
  "store_click",
  "purchase",
  "subscription",
] as const;
export const standardAnalyticsEvents = [
  "registration",
  "download",
  "store_click",
  "purchase",
  "subscription",
  "lead_created",
  "order_created",
  "payment_completed",
  "cart_abandoned",
] as const;
const currencies = new Set(Intl.supportedValuesOf("currency"));
export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .refine((v) => currencies.has(v), "CURRENCY_UNSUPPORTED");
export function currencyMinorUnitExponent(currency: string) {
  currencySchema.parse(currency);
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits!;
}
export const goalDefinitionSchema = z
  .strictObject({
    id: uuid,
    revision: z.number().int().min(1).max(2147483647),
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["url", "event", "business"]),
    classification: z.enum(["micro", "macro"]).optional(),
    match: z.string().min(1).max(2048),
    category: z.enum(goalCategories).default("custom"),
    enabled: z.boolean().default(true),
    requireServer: z.boolean().default(false),
    currency: currencySchema.optional(),
  })
  .superRefine((v, c) => {
    if (
      (v.classification === "macro" || v.kind === "business") &&
      (v.classification !== "macro" ||
        v.kind !== "business" ||
        !v.requireServer ||
        !businessOutcomeKinds.some((kind) => kind === v.match))
    )
      c.addIssue({
        code: "custom",
        message: "MACRO_GOAL_REQUIRES_BUSINESS_OUTCOME",
      });
    if (["purchase", "subscription"].includes(v.category) && !v.requireServer)
      c.addIssue({ code: "custom", message: "PURCHASE_GOALS_REQUIRE_SERVER" });
    if (v.kind === "url") {
      try {
        const u = new URL(v.match);
        if (
          !["http:", "https:"].includes(u.protocol) ||
          u.username ||
          u.password ||
          u.search ||
          u.hash ||
          u.href !== v.match
        )
          throw new Error();
      } catch {
        c.addIssue({
          code: "custom",
          message: "SANITIZED_EXACT_GOAL_URL_REQUIRED",
        });
      }
    } else if (!/^[\p{L}\p{N} _.-]{1,100}$/u.test(v.match))
      c.addIssue({ code: "custom", message: "SAFE_EVENT_NAME_REQUIRED" });
  });
export const funnelDefinitionSchema = z.strictObject({
  id: uuid,
  revision: z.number().int().min(1).max(2147483647),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  steps: z
    .array(
      z.strictObject({
        goalId: uuid,
        goalRevision: z.number().int().positive(),
      }),
    )
    .min(2)
    .max(8),
  windowSeconds: z.number().int().min(1).max(604800).default(86400),
});
export const conversionConfigSchema = z
  .strictObject({
    goals: z.array(goalDefinitionSchema).max(50).default([]),
    funnels: z.array(funnelDefinitionSchema).max(20).default([]),
  })
  .superRefine((v, c) => {
    if (
      new Set(v.goals.map((g) => g.id)).size !== v.goals.length ||
      new Set(v.funnels.map((f) => f.id)).size !== v.funnels.length
    )
      c.addIssue({
        code: "custom",
        message: "DUPLICATE_CONVERSION_DEFINITION_ID",
      });
    const goals = new Map(v.goals.map((g) => [g.id, g]));
    for (const funnel of v.funnels) {
      for (const step of funnel.steps) {
        const goal = goals.get(step.goalId);
        if (goal?.revision !== step.goalRevision)
          c.addIssue({
            code: "custom",
            message: "FUNNEL_GOAL_REVISION_MISSING",
          });
        else if (goal.kind === "business")
          c.addIssue({
            code: "custom",
            message: "FUNNEL_BUSINESS_GOAL_UNSUPPORTED",
          });
      }
    }
  });
export type GoalDefinition = z.infer<typeof goalDefinitionSchema>;
export type FunnelDefinition = z.infer<typeof funnelDefinitionSchema>;
export type ConversionConfig = z.infer<typeof conversionConfigSchema>;
export const serverConversionSchema = z
  .strictObject({
    key: uuid,
    amountMinor: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    currency: currencySchema.optional(),
  })
  .refine(
    (v) => (v.amountMinor === undefined) === (v.currency === undefined),
    "AMOUNT_CURRENCY_PAIR_REQUIRED",
  );
export type ServerConversion = z.infer<typeof serverConversionSchema>;
export function goalSemantics(g: GoalDefinition) {
  return JSON.stringify([
    g.kind,
    g.match,
    g.category,
    g.requireServer,
    g.currency ?? null,
    g.classification ?? null,
  ]);
}
export function funnelSemantics(f: FunnelDefinition) {
  return JSON.stringify([f.steps, f.windowSeconds]);
}
/** Name/enabled are presentation/activation; matching and ordered steps are immutable within a revision. */
export function assertConversionConfigRevision(
  previous: unknown,
  next: unknown,
) {
  const before = conversionConfigSchema.parse(previous),
    after = conversionConfigSchema.parse(next);
  for (const [oldRows, newRows, semantic] of [
    [before.goals, after.goals, goalSemantics],
    [before.funnels, after.funnels, funnelSemantics],
  ] as const) {
    for (const row of newRows) {
      const old = oldRows.find((x) => x.id === row.id);
      if (!old) continue;
      if (
        row.revision < old.revision ||
        (row.revision === old.revision &&
          semantic(row as never) !== semantic(old as never))
      )
        throw new Error("ANALYTICS_DEFINITION_REVISION_CONFLICT");
    }
  }
  return after;
}
export type RevenueAmount = {
  currency: string;
  amountMinor: number;
  minorUnitExponent: number;
};
export type ConversionTotals = {
  conversions: number | null;
  convertedSessions: number;
  conversionRate: number | null;
  revenueByCurrency: RevenueAmount[];
  unvaluedConversions: number;
  currencyMismatchConversions: number;
};
export type GoalConversionRow = ConversionTotals & {
  goalId: string;
  goalRevision: number;
  name: string;
  category: GoalDefinition["category"];
};
