import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  configurationPayload,
  currencyValue,
  type ConversionConfiguration,
  type GoalDefinition,
} from "./conversion-api";
import { Revenue } from "./conversion-results";
import {
  WebsiteAnalyticsFacts,
  type WebsiteAnalyticsResult,
} from "@/platform/analytics/website-analytics";
const goal: GoalDefinition = {
  id: "33333333-3333-4333-8333-333333333333",
  revision: 2,
  name: "Signup",
  kind: "event",
  match: "signup",
  category: "registration",
  enabled: true,
  requireServer: true,
};
const saved = {
  site: { version: 7 },
  goals: [goal],
  funnels: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      revision: 3,
      name: "Signup flow",
      enabled: true,
      windowSeconds: 1800,
      steps: [
        { goalId: goal.id, goalRevision: 2 },
        { goalId: goal.id, goalRevision: 2 },
      ],
    },
  ],
} as ConversionConfiguration;
describe("native conversion definitions and value presentation", () => {
  it("keeps unchanged revision, increments changed semantics and updates funnel references", () => {
    const unchanged = configurationPayload(saved, saved);
    expect(unchanged.version).toBe(7);
    expect(unchanged.goals[0].revision).toBe(2);
    expect(unchanged.funnels[0].revision).toBe(3);
    const changed = configurationPayload(
      { ...saved, goals: [{ ...goal, match: "signup_complete" }] },
      saved,
    );
    expect(changed.goals[0].revision).toBe(3);
    expect(changed.funnels[0].steps[0].goalRevision).toBe(3);
    expect(changed.funnels[0].revision).toBe(4);
  });
  it("creates revision one and never adds differently denominated currencies", () => {
    expect(
      configurationPayload(
        {
          ...saved,
          goals: [{ ...goal, id: "new", revision: 99 }],
          funnels: [],
        },
        saved,
      ).goals[0].revision,
    ).toBe(1);
    expect(
      currencyValue(
        { currency: "KWD", amountMinor: 1234, minorUnitExponent: 3 },
        "en",
      ),
    ).toContain("1.234");
    expect(
      currencyValue(
        { currency: "JPY", amountMinor: 250, minorUnitExponent: 0 },
        "en",
      ),
    ).toBe("¥250");
    expect(
      currencyValue(
        { currency: "EUR", amountMinor: 1205, minorUnitExponent: 2 },
        "en",
      ),
    ).toBe("€12.05");
    const html = renderToStaticMarkup(
      <Revenue
        locale="en"
        totals={{
          conversions: 2,
          convertedSessions: 1,
          conversionRate: null,
          revenueByCurrency: [
            { currency: "EUR", amountMinor: 1205, minorUnitExponent: 2 },
            { currency: "USD", amountMinor: 700, minorUnitExponent: 2 },
          ],
          unvaluedConversions: 1,
          currencyMismatchConversions: 1,
        }}
      />,
    );
    expect(html).toContain("€12.05");
    expect(html).toContain("$7.00");
    expect(html).toContain("Different currencies are never added together");
  });
  it("preserves source and null metrics in cross-module consumers", () => {
    const facts: WebsiteAnalyticsResult = {
      source: "orbit-native",
      metricDefinition: "orbit-native-v1",
      binding: { provider: "native", siteId: goal.id },
      period: {
        startDate: "2026-12-01",
        endDate: "2026-12-02",
        timezone: "Europe/Berlin",
      },
      dataThrough: null,
      quality: {
        status: "partial",
        reasons: ["VISITOR_IDENTIFIERS_INCOMPLETE"],
        missingDays: ["2026-12-01"],
      },
      metrics: {
        pageviews: 0,
        sessions: null,
        visitors: null,
        conversions: 0,
        convertedSessions: null,
        revenue: null,
      },
      rows: [],
    };
    const html = renderToStaticMarkup(
      <WebsiteAnalyticsFacts report={facts} locale="en" />,
    );
    expect(html).toContain("Orbit Native Analytics");
    expect(html).toContain("orbit-native-v1");
    expect(html).toContain(">0</td>");
    expect(html).toContain(">—</td>");
    expect(html).toContain("Observed data does not prove complete capture");
    expect(html).not.toContain("€0");
  });
});
