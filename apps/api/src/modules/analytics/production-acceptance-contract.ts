import { z } from "zod";
import type { SavedMatomoDataset } from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import { currencyMinorUnitExponent } from "../../../../../packages/analytics-store/src/conversion-contract.ts";

export const pilotTimezone = "Europe/Berlin";
export const acceptanceDefinition = "orbit-production-acceptance-v1";
export const pilotMetricDefinition = "orbit-native-v2";
export const replayWindowMs = 7 * 86_400_000;
export const acceptanceFingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const gitRevision = z.string().regex(/^[a-f0-9]{40}$/);
const uuid = z.uuid().transform((value) => value.toLowerCase());
const version = z.int().positive();
const dataset = z.discriminatedUnion("datasetKind", [
  z.strictObject({ datasetKind: z.literal("transfer"), importId: uuid }),
  z.strictObject({
    datasetKind: z.literal("marketing"),
    connectionId: uuid,
    externalSiteId: z.string().regex(/^[1-9]\d{0,9}$/),
    timezone: z.literal(pilotTimezone),
  }),
]);
const release = z.strictObject({ orbit: gitRevision, familyPlan: gitRevision });
const sessionScope = z.strictObject({
  evidenceSha256: acceptanceFingerprint,
  matchedConsentCohort: z.literal(true),
  matchedSessionRules: z.literal(true),
  matchedPageAndSegmentScope: z.literal(true),
});
export const pilotOutcomes = [
  "registration_completed",
  "subscription_activated",
  "payment_completed",
] as const;
const exactPaidAmount = z
  .strictObject({
    currency: z.string().regex(/^[A-Z]{3}$/),
    amountMinor: z.string().regex(/^[1-9]\d{0,31}$/),
    minorUnitExponent: z.int().min(0).max(4),
  })
  .superRefine((item, ctx) => {
    try {
      if (currencyMinorUnitExponent(item.currency) === item.minorUnitExponent)
        return;
    } catch {
      // Unknown currencies cannot qualify as reconciled amounts.
    }
    ctx.addIssue({
      code: "custom",
      message: "ANALYTICS_AP05_CURRENCY_INVALID",
    });
  });
const outcomeEvidence = z.strictObject({
  goalId: uuid,
  goalRevision: version,
  eligibleCount: version,
});
const sourceReconciliation = z
  .strictObject({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    sourceEvidenceSha256: acceptanceFingerprint,
    outcomes: z.strictObject({
      registration_completed: outcomeEvidence,
      subscription_activated: outcomeEvidence,
      payment_completed: outcomeEvidence,
    }),
    grossPaidByCurrency: z.array(exactPaidAmount).min(1).max(64),
  })
  .superRefine((value, ctx) => {
    const currencies = value.grossPaidByCurrency.map((entry) => entry.currency);
    if (
      new Set(currencies).size !== currencies.length ||
      new Set(Object.values(value.outcomes).map((outcome) => outcome.goalId))
        .size !== pilotOutcomes.length
    )
      ctx.addIssue({
        code: "custom",
        message: "ANALYTICS_AP05_DUPLICATE_RECONCILIATION",
      });
  });

export const configureProductionAcceptanceInput = z.discriminatedUnion(
  "action",
  [
    z.strictObject({
      action: z.literal("start"),
      version,
      dataset,
      release,
      pilotReadinessSha256: acceptanceFingerprint,
      siteLinkEvidenceSha256: acceptanceFingerprint.optional(),
      sessionScope: sessionScope.optional(),
    }),
    z.strictObject({ action: z.literal("pause"), version }),
  ],
);
export const productionReconciliationInput = sourceReconciliation.safeExtend({
  version,
});
export const productionPilotSchema = z.strictObject({
  id: uuid,
  active: z.boolean(),
  startedBy: z.string().min(1).max(255),
  startDate: z.iso.date(),
  siteConfigVersion: version,
  dataset,
  release,
  pilotReadinessSha256: acceptanceFingerprint,
  siteLinkEvidenceSha256: acceptanceFingerprint.optional(),
  sessionScope: sessionScope.optional(),
  reconciliation: sourceReconciliation.optional(),
});
export type ProductionPilot = z.output<typeof productionPilotSchema>;

/** Shift a calendar label, never a site-local timestamp. */
export function shiftPilotDate(value: string, days: number) {
  return new Date(Date.parse(value) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function matchesPilotDataset(
  binding: ProductionPilot["dataset"],
  candidate: SavedMatomoDataset,
) {
  return (
    candidate.timezone === pilotTimezone &&
    candidate.kind === binding.datasetKind &&
    (binding.datasetKind === "transfer"
      ? candidate.id === binding.importId
      : candidate.connectionId === binding.connectionId &&
        candidate.externalSiteId === binding.externalSiteId)
  );
}
