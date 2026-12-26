export const businessOutcomeKinds = [
  "registration_completed",
  "order_completed",
  "payment_completed",
  "subscription_activated",
] as const;
export type BusinessOutcomeKind = (typeof businessOutcomeKinds)[number];

export const conversionClasses = ["micro", "macro", "legacy"] as const;
export const conversionSources = [
  "browser_observed",
  "server_observed",
  "server_confirmed",
] as const;
export const conversionV2 = "orbit-conversions-v2" as const;
export const conversionGoalCategories = [
  "custom",
  "registration",
  "download",
  "store_click",
  "purchase",
  "subscription",
] as const;
export type ConversionGoalCategory = (typeof conversionGoalCategories)[number];
export type ConversionClass = (typeof conversionClasses)[number];
export type ConversionSource = (typeof conversionSources)[number];
export type ExactConversionValue = {
  currency: string;
  amountMinor: string;
  minorUnitExponent: number;
};
export type ConversionV2Counts = {
  outcomes: number | null;
  goalMatches: number | null;
  convertedSessions: number | null;
  eligibleSessions: number | null;
  conversionRate: number | null;
  unattributedConfirmedOutcomes: number | null;
  outsideCohortConfirmedOutcomes: number | null;
};
export type ConversionV2Breakdown = {
  byClass: Record<ConversionClass, ConversionV2Counts>;
  bySource: Record<ConversionSource, number | null>;
  byCategory?: Partial<
    Record<ConversionGoalCategory, Record<ConversionClass, ConversionV2Counts>>
  >;
  confirmedAttributionComplete?: boolean;
} & Pick<
  ConversionV2Counts,
  | "outcomes"
  | "goalMatches"
  | "unattributedConfirmedOutcomes"
  | "outsideCohortConfirmedOutcomes"
> & {
    grossPaidByCurrency: ExactConversionValue[];
    orderValueByCurrency: ExactConversionValue[];
  };
export type ConversionV2GoalFields = {
  classification: ConversionClass;
  outcomeKind?: (typeof businessOutcomeKinds)[number];
  measurement: ConversionV2Counts;
  grossPaidByCurrency: ExactConversionValue[];
  orderValueByCurrency: ExactConversionValue[];
};
