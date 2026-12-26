import type {
  ConversionV2Breakdown,
  ConversionV2Counts,
} from "../../packages/module-contracts/src/analytics-conversions";

const macro: ConversionV2Counts = {
  outcomes: 2,
  goalMatches: 4,
  eligibleSessions: 2,
  convertedSessions: 1,
  conversionRate: 0.5,
  unattributedConfirmedOutcomes: 1,
  outsideCohortConfirmedOutcomes: 0,
};
export const conversionBreakdownFixture: ConversionV2Breakdown = {
  outcomes: 5,
  goalMatches: 7,
  byClass: {
    macro,
    micro: {
      ...macro,
      outcomes: 3,
      goalMatches: 3,
      eligibleSessions: 3,
      convertedSessions: 3,
      conversionRate: 1,
      unattributedConfirmedOutcomes: 0,
    },
    legacy: {
      outcomes: null,
      goalMatches: null,
      eligibleSessions: null,
      convertedSessions: null,
      conversionRate: null,
      unattributedConfirmedOutcomes: null,
      outsideCohortConfirmedOutcomes: null,
    },
  },
  bySource: { server_confirmed: 2, server_observed: 0, browser_observed: 3 },
  unattributedConfirmedOutcomes: 1,
  outsideCohortConfirmedOutcomes: 0,
  grossPaidByCurrency: [
    { currency: "EUR", amountMinor: "9007199254740993", minorUnitExponent: 2 },
    { currency: "JPY", amountMinor: "880", minorUnitExponent: 0 },
  ],
  orderValueByCurrency: [
    { currency: "EUR", amountMinor: "1150", minorUnitExponent: 2 },
  ],
};
