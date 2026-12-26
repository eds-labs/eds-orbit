import { test, expect, type Page } from "./fixtures";
import { analyticsSiteAttributionReportSchema } from "../../../packages/module-contracts/src/analytics-attribution";

const projectId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const siteId = "33333333-3333-4333-8333-333333333333";
const seoSiteId = "44444444-4444-4444-8444-444444444444";
const testSiteId = "55555555-5555-4555-8555-555555555555";
const campaignId = "66666666-6666-4666-8666-666666666666";
const macroGoalId = "77777777-7777-4777-8777-777777777777";
const projectPath = `/p/${projectId}`;
const apiPrefix = `/api/projects/${projectId}`;
const nativePath = `${apiPrefix}/analytics/sites`;
const campaign = {
  id: campaignId,
  label: "Winter launch",
  destination: "https://example.test/launch",
  channel: "email",
  source: "owned",
  medium: "email",
  name: "winter",
  legacyAliases: [],
};
const user = {
  id: "attribution-test-user",
  name: "Attribution QA",
  email: "review@example.test",
  locale: "en",
};

async function fixture(
  page: Page,
  canManage = true,
  role = canManage ? "editor" : "viewer",
) {
  const modules = ["analytics", "marketing", "social", "ads", "seo"];
  const requests: URL[] = [];
  const writes: unknown[] = [];
  const site = {
    id: siteId,
    name: "Campaign website",
    kind: "website",
    trafficClass: "measurement",
    timezone: "Europe/Berlin",
    enabled: true,
  };
  const testSite = {
    ...site,
    id: testSiteId,
    name: "Analytics staging",
    trafficClass: "test",
    testKind: "internal",
  };
  let saved: typeof campaign | null = canManage ? null : campaign;
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "en"));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const query = url.searchParams;
    const json = (value: unknown, status = 200) =>
      route.fulfill({ json: value, status });
    if (path === "/api/setup") return json({ configured: true });
    if (path === "/api/me")
      return json({
        user,
        projects: [
          {
            id: projectId,
            workspaceId,
            name: "AP04 QA",
            timezone: "Europe/Berlin",
            role,
            language: "en",
            mode: "observe",
            paused: false,
            generation: 0,
          },
        ],
        workspaces: [{ id: workspaceId, name: "AP04 QA", role }],
      });
    if (path === `${apiPrefix}/modules`)
      return json({
        enabled: true,
        modules: modules.map((id) => ({ id, enabled: true, access: role })),
        features: {},
      });
    if (path === "/api/management/capabilities")
      return json({
        flags: {},
        system: [],
        account: [],
        organizations: [],
        projects: [],
      });
    if (path === `${apiPrefix}/seo`)
      return json({
        canManage,
        providers: [],
        websites: [
          {
            id: seoSiteId,
            name: "Tracked SEO website",
            url: "https://example.test",
            properties: [],
          },
        ],
      });
    if (path === `${apiPrefix}/seo/websites/${seoSiteId}/analytics`) {
      const details = {
        state: "complete",
        period: { startDate: "2026-12-01", endDate: "2026-12-07" },
        timezone: "Europe/Berlin",
        dataThrough: null,
        coverage: null,
        warnings: [],
      };
      return json({
        searchConsole: {
          ...details,
          clicks: 4,
          impressions: 9,
          pageCoverage: "not_imported",
          pageFetchedAt: null,
        },
        analytics: {
          ...details,
          source: "native",
          attribution: "visit_source",
          visits: 6,
          conversions: 1,
          conversionRate: 1 / 6,
        },
        landingPages: [],
        goals: [],
        warnings: [],
      });
    }
    if (path === nativePath)
      return json({
        sites: query.get("trafficClass") === "all" ? [testSite, site] : [site],
        canManage,
        collectorUrl: null,
      });
    if (path.endsWith("/campaign-catalog")) {
      if (request.method() === "GET")
        return json({ campaigns: saved ? [saved] : [], canManage });
      const body = request.postDataJSON();
      writes.push(body);
      saved = { ...body, id: campaignId };
      return json(saved, 201);
    }
    if (path.endsWith(`/campaign-catalog/${campaignId}/link`)) {
      const body = request.postDataJSON();
      writes.push(body);
      const target = new URL(body.destination);
      for (const key of ["utm_id", "utm_campaign"])
        target.searchParams.delete(key);
      target.searchParams.set("utm_id", campaignId);
      target.searchParams.set("utm_campaign", "winter");
      return json({ url: target.href, campaignId });
    }
    if (path === `${apiPrefix}/seo/websites/${seoSiteId}/analytics/goals`)
      return json({
        source: "native",
        state: "complete",
        options: [],
        mappings: [],
      });
    if (path.endsWith("/goals"))
      return json({
        goals: [
          {
            id: macroGoalId,
            name: "Paid subscription",
            kind: "business",
            classification: "macro",
          },
          { id: "browser-goal", name: "Clicked CTA", classification: "micro" },
        ],
      });
    if (path.endsWith("/attribution") || path.endsWith("/website-analytics")) {
      requests.push(url);
      const model =
        query.get("model") ?? query.get("attributionModel") ?? "session_source";
      const dimension =
        query.get("attributionDimension") ??
        query.get("dimension") ??
        "campaign";
      const selectedSite = path.includes(testSiteId) ? testSite : site;
      const filtered = query.get("campaignId") === campaignId;
      const startDate = query.get("startDate");
      const endDate = query.get("endDate");
      const report = analyticsSiteAttributionReportSchema.parse({
        source: "orbit-native",
        site: {
          id: selectedSite.id,
          name: selectedSite.name,
          timezone: selectedSite.timezone,
        },
        metricDefinition: "orbit-attribution-v1",
        model,
        dimension,
        lookbackDays: 30,
        totalRows: 1,
        campaignId: query.get("campaignId"),
        macroGoalId: query.get("macroGoalId"),
        sourceFilter: query.get("source"),
        page: query.get("page"),
        period: {
          startDate,
          endDate,
          start: new Date(`${startDate}T00:00:00+01:00`).toISOString(),
          end: new Date(
            Date.parse(`${endDate}T00:00:00+01:00`) + 86_400_000,
          ).toISOString(),
          timezone: "Europe/Berlin",
        },
        rows:
          dimension === "country"
            ? [
                {
                  key: "unknown",
                  label: "Unknown",
                  campaignId: null,
                  channel: null,
                  platform: null,
                  visitors: null,
                  sessions: 1,
                  pageviews: 1,
                  events: 3,
                  microConversions: null,
                  macroConversions: null,
                  macroEligibleSessions: null,
                  macroConvertedSessions: null,
                  macroConversionRate: null,
                  grossPaidByCurrency: [],
                },
              ]
            : [
                {
                  key: campaignId,
                  label: "Winter launch",
                  campaignId,
                  channel: "email",
                  platform: null,
                  visitors: 3,
                  sessions: 4,
                  pageviews: 8,
                  events: 10,
                  microConversions: 2,
                  macroConversions: 1,
                  macroEligibleSessions: 4,
                  macroConvertedSessions: 1,
                  macroConversionRate: 0.25,
                  grossPaidByCurrency: [
                    {
                      amountMinor: "1234",
                      currency: "EUR",
                      minorUnitExponent: 2,
                    },
                    {
                      amountMinor: "5600",
                      currency: "USD",
                      minorUnitExponent: 2,
                    },
                  ],
                },
              ],
        quality: {
          status: filtered ? "observed" : "partial",
          reasons: dimension === "country" ? ["UNKNOWN_GEOGRAPHY"] : [],
          observedEvents: 8,
          historicalBrowserEvents: 0,
          unknownAcquisitionEvents: 0,
          unknownIdentityEvents: 0,
          ambiguousIdentityEvents: 0,
          unknownCampaignEntries: 0,
          invalidCampaignEntries: 0,
          unknownGeographyEvents: dimension === "country" ? 1 : null,
          samePeriodConfirmedAcquisition: filtered ? true : null,
          paidRevenueComplete: dimension !== "country",
          lateArrivalWindowOpen: false,
          macroGoalConfigured: query.has("macroGoalId") ? true : null,
          unattributedConfirmedOutcomes: 0,
          pendingEvents: 0,
          quarantinedEvents: 0,
          pendingMaterializations: 0,
        },
        dataThrough: "2026-12-29T10:00:00Z",
      });
      return json(
        path.includes("/seo/")
          ? { attribution: report }
          : path.endsWith("/website-analytics")
            ? {
                attribution: report,
                performance: {
                  costMicros: null,
                  currency: null,
                  cpcMicros: null,
                  cpaMicros: null,
                  roas: null,
                  reasons: ["COST_DATA_UNAVAILABLE"],
                },
              }
            : report,
      );
    }
    if (path.endsWith("/social/analytics")) return json({ items: [] });
    if (path.endsWith("/marketing/matomo-trend"))
      return json({ items: [], truncated: false });
    return json({ error: { code: "NOT_FOUND" } }, 404);
  });
  return { requests, writes };
}

test("shares campaign IDs and only replaces existing UTM parameters with explicit approval", async ({
  page,
}) => {
  const { writes } = await fixture(page);
  await page.goto(`${projectPath}/ads/performance`);
  let generator = page
    .locator("details")
    .filter({ hasText: "Campaign link generator" });
  await generator
    .getByText("Campaign link generator", { exact: true })
    .press("Enter");
  await generator.getByLabel("Website or app").selectOption(siteId);
  await generator.getByRole("button", { name: "Register campaign" }).click();
  await generator.getByLabel("Campaign label").fill("Winter launch");
  await generator.getByLabel("Destination URL").fill(campaign.destination);
  await generator.getByLabel("Channel", { exact: true }).selectOption("email");
  for (const [field, value] of Object.entries({
    utm_source: "owned",
    utm_medium: "email",
    utm_campaign: "winter",
    utm_term: "bundle",
    utm_content: "hero",
    utm_source_platform: "inhouse",
    utm_creative_format: "text",
    utm_marketing_tactic: "newsletter",
  })) {
    await generator.getByLabel(field, { exact: true }).fill(value);
  }
  await generator.getByRole("button", { name: "Save campaign" }).click();
  await expect(generator.getByLabel("Registered campaign")).toHaveValue(
    campaignId,
  );
  await generator
    .getByLabel("Destination URL")
    .fill(`${campaign.destination}?utm_campaign=old`);
  const preview = generator.getByRole("button", { name: "Generate preview" });
  await expect(preview).toBeDisabled();
  await generator
    .getByLabel("Replace existing UTM parameters in the preview")
    .check();
  await preview.click();
  await expect(generator.getByLabel("Generated link")).toHaveValue(
    new RegExp(`utm_id=${campaignId}&utm_campaign=winter$`),
  );
  expect(writes).toEqual([
    {
      label: campaign.label,
      destination: campaign.destination,
      channel: campaign.channel,
      source: campaign.source,
      medium: campaign.medium,
      name: campaign.name,
      legacyAliases: [],
      term: "bundle",
      content: "hero",
      sourcePlatform: "inhouse",
      creativeFormat: "text",
      marketingTactic: "newsletter",
    },
    {
      destination: `${campaign.destination}?utm_campaign=old`,
      replaceExisting: true,
    },
  ]);
  for (const module of ["social", "marketing"]) {
    await page.goto(`${projectPath}/${module}/analytics`);
    generator = page
      .locator("details")
      .filter({ hasText: "Campaign link generator" });
    await generator
      .getByText("Campaign link generator", { exact: true })
      .press("Enter");
    await generator.getByLabel("Website or app").selectOption(siteId);
    await generator.getByLabel("Registered campaign").selectOption(campaignId);
    await expect(generator.getByLabel("Destination URL")).toHaveValue(
      campaign.destination,
    );
  }
});

test("drills into versioned campaign facts and keeps test-site and missing values separate", async ({
  page,
}) => {
  const { requests } = await fixture(page, false);
  await page.goto(
    `${projectPath}/analytics/attribution?startDate=2026-12-01&endDate=2026-12-07`,
  );
  await expect(
    page.getByRole("heading", { name: "Attribution", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Website or app")).toHaveValue(siteId);
  await expect(page.getByText(/orbit-attribution-v1/)).toBeVisible();
  const table = page.getByRole("region", { name: "Campaign", exact: true });
  await expect(table.getByText("€12.34", { exact: true })).toBeVisible();
  await expect(table.getByText("$56.00", { exact: true })).toBeVisible();
  await page.getByLabel("Attribution model").selectOption("first_touch");
  await page.getByLabel("Confirmed macro goal").selectOption(macroGoalId);
  await page.getByRole("button", { name: "Analyze attribution" }).click();
  await expect(page).toHaveURL(/model=first_touch/);
  await table.getByRole("button", { name: "Winter launch" }).click();
  await expect(page).toHaveURL(new RegExp(`campaignId=${campaignId}`));
  expect(
    requests.some(
      (url) =>
        url.pathname === `${nativePath}/${siteId}/attribution` &&
        url.searchParams.get("startDate") === "2026-12-01" &&
        url.searchParams.get("endDate") === "2026-12-07" &&
        url.searchParams.get("model") === "first_touch" &&
        url.searchParams.get("campaignId") === campaignId &&
        url.searchParams.get("macroGoalId") === macroGoalId,
    ),
  ).toBe(true);
  await page.getByLabel("Website or app").selectOption(testSiteId);
  await page.getByLabel("Group by").selectOption("country");
  await page.getByRole("button", { name: "Analyze attribution" }).click();
  const countries = page.getByRole("region", { name: "Country", exact: true });
  await expect(
    countries.getByRole("rowheader", { name: "Unknown" }),
  ).toBeVisible();
  await expect(countries.getByText("—", { exact: true }).first()).toBeVisible();
  expect(requests.at(-1)?.pathname).toBe(
    `${nativePath}/${testSiteId}/attribution`,
  );
  expect(requests.at(-1)?.searchParams.has("campaignId")).toBe(false);
  expect(requests.at(-1)?.searchParams.has("macroGoalId")).toBe(false);
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.getByLabel("Attribution model")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(391);
});

test("passes Ads attribution selectors and leaves unsupported cost ratios unmeasured", async ({
  page,
}) => {
  const { requests, writes } = await fixture(page, false, "editor");
  await page.goto(`${projectPath}/ads/performance`);
  await page.getByLabel("Analytics source").selectOption("native");
  await page.getByLabel("Website or app").selectOption(siteId);
  await page.getByLabel("Analyze attribution", { exact: true }).check();
  await page.getByLabel("Attribution model").selectOption("last_non_direct");
  await page.getByLabel("Campaign", { exact: true }).selectOption(campaignId);
  await page.getByLabel("Macro-conversions · CPA").selectOption(macroGoalId);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText(/orbit-attribution-v1/)).toBeVisible();
  await expect(page.getByText("CPA", { exact: true })).toBeVisible();
  await expect(
    page
      .locator("dl")
      .filter({ hasText: "CPA" })
      .getByText("—", { exact: true }),
  ).toHaveCount(4);
  expect(requests.at(-1)?.pathname).toBe(`${apiPrefix}/ads/website-analytics`);
  expect(requests.at(-1)?.searchParams.get("attributionModel")).toBe(
    "last_non_direct",
  );
  expect(requests.at(-1)?.searchParams.get("attributionDimension")).toBe(
    "campaign",
  );
  expect(requests.at(-1)?.searchParams.get("campaignId")).toBe(campaignId);
  expect(requests.at(-1)?.searchParams.get("macroGoalId")).toBe(macroGoalId);
  expect(writes).toHaveLength(0);
  const generator = page
    .locator("details")
    .filter({ hasText: "Campaign link generator" });
  await generator
    .getByText("Campaign link generator", { exact: true })
    .press("Enter");
  await generator.getByLabel("Website or app").selectOption(siteId);
  await expect(
    generator
      .getByLabel("Registered campaign")
      .locator(`option[value="${campaignId}"]`),
  ).toHaveCount(1);
  await expect(
    generator.getByRole("button", { name: "Register campaign" }),
  ).toHaveCount(0);
});

test("uses the SEO website and canonical landing page binding for organic attribution", async ({
  page,
}) => {
  const { requests } = await fixture(page, false);
  const campaignPage = "https://example.test/launch";
  const filters = new URLSearchParams({
    website: seoSiteId,
    page: campaignPage,
  });
  await page.goto(`${projectPath}/seo/analytics?${filters}`);
  const section = page.getByRole("region", {
    name: "Attribution",
    exact: true,
  });
  await expect(section.getByLabel("Attribution model")).toHaveCount(0);
  await section.getByRole("button", { name: "Analyze attribution" }).click();
  await expect(section.getByText(/orbit-attribution-v1/)).toBeVisible();
  expect(requests.at(-1)?.pathname).toBe(
    `${apiPrefix}/seo/websites/${seoSiteId}/analytics/attribution`,
  );
  expect(requests.at(-1)?.searchParams.get("page")).toBe(campaignPage);
  expect(requests.at(-1)?.searchParams.get("startDate")).toBe("2026-12-01");
  expect(requests.at(-1)?.searchParams.get("endDate")).toBe("2026-12-07");
  expect(requests.at(-1)?.searchParams.has("siteId")).toBe(false);
  expect(requests.at(-1)?.searchParams.has("attributionModel")).toBe(false);
});
