import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import {
  setEntitlementsResolver,
  defaultEntitlements,
} from "../src/platform/entitlements/entitlements.ts";
import { loadConfig } from "../../../packages/config/src/index.ts";
import { buildServer } from "../src/server.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import { createAdsProject, type AdsProject } from "./support/ads-fixtures.ts";
import {
  cimdFetchFor,
  createFlowDriver,
  metadata,
  type Json,
} from "./mcp-oauth-flow-helpers.ts";
import { createSite } from "../src/modules/analytics/service.ts";
import { analyticsTools } from "../src/modules/analytics/tools.ts";
import type { AnalyticsDataQuality } from "../../../packages/analytics-store/src/data-quality.ts";
import { lacksModuleConsent } from "../src/platform/mcp/scopes.ts";
import { conversionBreakdownFixture } from "../../../packages/module-contracts/test-fixtures/native-analytics-conversions.ts";
import { sessionQualityFixtureMetrics } from "../../../packages/module-contracts/test-fixtures/native-analytics-session-quality.ts";
const remote = vi.hoisted(() => ({
  sites: new Map<string, any>(),
  reads: 0,
  matomoConnector: "90000000-0000-4000-8000-000000000001",
}));
function facts(metricDefinition = "orbit-native-v1") {
  return {
    source: "orbit-native",
    metricDefinition,
    period: {
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      timezone: "UTC",
      start: "2026-12-01T00:00:00Z",
      end: "2026-12-03T00:00:00Z",
    },
    dataThrough: "2026-12-02T12:00:00Z",
    metrics:
      metricDefinition === "orbit-native-v2"
        ? sessionQualityFixtureMetrics
        : {
            pageviews: 3,
            events: 1,
            visitors: null,
            sessions: null,
            conversions: 0,
          },
    rows: [],
    totalRows: 0,
    quality: {
      status: "partial",
      reasons: ["VISITOR_IDENTIFIERS_INCOMPLETE"],
      missingDays: [],
      coverage: {
        totalEvents: 4,
        visitorIdentifiedEvents: 0,
        sessionIdentifiedEvents: 0,
      },
    },
  };
}
const attributionFixture = (input: {
  model?: string;
  dimension?: string;
  campaignId?: string;
  macroGoalId?: string;
  page?: string;
  source?: string;
}) => ({
  source: "orbit-native",
  metricDefinition: "orbit-attribution-v1",
  model: input.model ?? "last_non_direct",
  dimension: input.dimension ?? "campaign",
  campaignId: input.campaignId ?? null,
  macroGoalId: input.macroGoalId ?? null,
  page: input.page ?? null,
  sourceFilter: input.source ?? null,
  lookbackDays: 30,
  period: facts().period,
  dataThrough: facts().dataThrough,
  quality: {
    status: "partial",
    reasons: ["UNKNOWN_ACQUISITION"],
    observedEvents: 4,
    historicalBrowserEvents: 0,
    unknownAcquisitionEvents: 1,
    unknownIdentityEvents: 0,
    ambiguousIdentityEvents: 0,
    unknownCampaignEntries: 0,
    invalidCampaignEntries: 0,
    unknownGeographyEvents: null,
    samePeriodConfirmedAcquisition: input.campaignId ? true : null,
    paidRevenueComplete: true,
    lateArrivalWindowOpen: false,
    macroGoalConfigured: input.macroGoalId ? true : null,
    unattributedConfirmedOutcomes: 0,
    pendingEvents: 0,
    quarantinedEvents: 0,
    pendingMaterializations: 0,
  },
  rows: [
    {
      key: input.campaignId ?? "unknown",
      label: "Family newsletter",
      campaignId: input.campaignId ?? null,
      channel: "email",
      platform: null,
      visitors: 1,
      sessions: 1,
      pageviews: 1,
      events: 0,
      microConversions: 0,
      macroConversions: 1,
      macroEligibleSessions: 1,
      macroConvertedSessions: 1,
      macroConversionRate: 1,
      grossPaidByCurrency: [
        { currency: "KWD", amountMinor: "1299", minorUnitExponent: 3 },
      ],
    },
  ],
  totalRows: 1,
});
vi.mock("../src/modules/analytics/store.ts", () => ({
  analyticsReportStore: () => ({
    getSite: async ({ siteId }: { siteId: string }) => remote.sites.get(siteId),
    readReport: async (
      _scope: unknown,
      input: { metricDefinition?: string },
    ) => {
      remote.reads++;
      return facts(input.metricDefinition);
    },
    readAttribution: async (
      _scope: unknown,
      input: Parameters<typeof attributionFixture>[0],
    ) => {
      remote.reads++;
      return attributionFixture(input);
    },
    readDataQuality: async (
      _scope: unknown,
      input: { metricDefinition?: AnalyticsDataQuality["metricDefinition"] },
    ): Promise<AnalyticsDataQuality> => ({
      source: "orbit-native",
      metricDefinition: input.metricDefinition ?? "orbit-native-v1",
      qualityDefinition: "orbit-data-quality-v1",
      period: {
        startDate: "2026-12-01",
        endDate: "2026-12-01",
        timezone: "UTC",
        start: "2026-12-01T00:00:00Z",
        end: "2026-12-02T00:00:00Z",
      },
      dataThrough: null,
      quality: { status: "observed", reasons: [], missingDays: [] },
      collector: { state: "healthy", checkedAt: "2026-12-02T12:00:00Z" },
      worker: { state: "healthy", checkedAt: "2026-12-02T12:00:00Z" },
      queue: {
        pending: 0,
        quarantined: 0,
        derivedPending: 0,
        oldestPendingAgeSeconds: null,
        derivedOldestAgeSeconds: null,
      },
      watermarks: { occurredAt: null, receivedAt: null, processedAt: null },
      diagnostics: {
        missingSessionIdentity: 0,
        missingVisitorIdentity: 0,
        unattributedBusinessConversions: 0,
      },
      days: [
        {
          date: "2026-12-01",
          status: "observed_zero",
          reasons: [],
          observedEvents: 0,
          acceptedEvents: 0,
          rejectedRequests: 0,
          duplicateEvents: 0,
          processedEvents: 0,
          quarantinedEvents: 0,
          retryAttempts: 0,
          unmappedBusinessConversions: 0,
          pendingEvents: 0,
          periodQuarantinedEvents: 0,
          derivedPending: 0,
          missingSessionIdentity: 0,
          missingVisitorIdentity: 0,
          collectorMinutesChecked: 1440,
          workerMinutesChecked: 1440,
          expectedMinutes: 1440,
        },
      ],
    }),
    readRealtime: async (_scope: unknown, metricDefinition?: string) =>
      facts(metricDefinition),
    readGoals: async () => ({
      goals: [],
      funnels: [],
      source: "orbit-native",
      metricDefinition: "orbit-native-v1",
    }),
    readConversions: async (
      _scope: unknown,
      input: { conversionDefinition?: string },
    ) => ({
      ...facts(input.conversionDefinition ? "orbit-native-v2" : undefined),
      ...(input.conversionDefinition && {
        conversionDefinition: input.conversionDefinition,
        conversionBreakdown: conversionBreakdownFixture,
      }),
      totals: {
        conversions: 0,
        convertedSessions: 0,
        conversionRate: null,
        revenueByCurrency: [],
        unvaluedConversions: 0,
        currencyMismatchConversions: 0,
      },
      goals: [],
    }),
    readFunnels: async () => ({ ...facts(), funnels: [] }),
    close: async () => {},
  }),
  analyticsProvisionStore: () => {
    throw new Error("REPORT_MUST_NOT_PROVISION");
  },
}));
vi.mock("../src/platform/modules/contributions.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../src/platform/modules/contributions.ts")
    >();
  const binding = { connectionId: remote.matomoConnector, siteId: "2" };
  const description = {
    binding,
    label: "Fixture Matomo",
    version: 1,
    timezones: ["UTC"],
    goals: [],
    warnings: [],
  };
  return {
    ...actual,
    registeredAnalyticsHistorySource: (source: string) =>
      source === "matomo"
        ? {
            list: async () => [description],
            describe: async () => description,
            savedPage: async (
              _tx: unknown,
              _scope: unknown,
              _binding: unknown,
              request: {
                reportMethod?: string;
                startDate: string;
                endDate: string;
              },
            ) => {
              const method = request.reportMethod ?? "VisitsSummary.get";
              const rows =
                method === "VisitsSummary.get"
                  ? [
                      {
                        id: "fixture-summary",
                        date: request.startDate,
                        label: "Matomo daily",
                        reportMethod: method,
                        metrics: {
                          sessions: 15,
                          pageviews: 21,
                          visitDurationSeconds: 100,
                        },
                        complete: true,
                        limitations: [],
                        sourceUpdatedAt: "2026-12-03T02:00:00Z",
                        sourceReceivedAt: "2026-12-03T02:00:00Z",
                        correctionVersion: 1,
                        deleted: false,
                      },
                    ]
                  : [];
              return {
                rows,
                totalRows: rows.length,
                dataThrough: rows[0]?.sourceUpdatedAt ?? null,
                lastCheckedAt: rows[0]?.sourceUpdatedAt ?? null,
                observations: [],
                missingDays: rows.length ? [] : [request.startDate],
              };
            },
          }
        : actual.registeredAnalyticsHistorySource(source),
  };
});
const storedReads = [
  "analytics_matomo_datasets",
  "analytics_matomo_reports",
  "analytics_provider_comparison",
];

const required = [
  "analytics_sites_list",
  "analytics_overview",
  "analytics_realtime",
  "analytics_visitors",
  "analytics_pages",
  "analytics_landing_pages",
  "analytics_sources",
  "analytics_campaigns",
  "analytics_attribution",
  "analytics_events",
  "analytics_goals",
  "analytics_conversions",
  "analytics_funnels",
  "analytics_data_quality",
  "analytics_sync_status",
];
const scopes =
  "openid email profile offline_access orbit:read orbit:analytics.read";
const client = `https://client.test/analytics-${randomUUID()}.json`,
  limitedClient = `https://client.test/analytics-limited-${randomUUID()}.json`;
const cimdFetch = cimdFetchFor(
  Object.fromEntries(
    [client, limitedClient].map((id) => [id, metadata(id, { scope: scopes })]),
  ),
);
describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("native Analytics MCP with actual OAuth and gateway", () => {
  let api: Awaited<ReturnType<typeof buildServer>>,
    gateway: Awaited<ReturnType<typeof buildMcpServer>>,
    project: AdsProject,
    foreign: AdsProject,
    config: ReturnType<typeof loadConfig>,
    token: string,
    limitedToken: string,
    siteId: string,
    foreignId: string;
  const driver = createFlowDriver({
    app: () => api,
    config: () => config,
    cookie: () => project.cookies.viewer,
    selection: () => ({
      workspaceId: project.workspaceId,
      projectIds: [project.projectId],
    }),
    defaultClientId: client,
  });
  async function rpc(method: string, params: Json, bearer = token) {
    const response = await gateway.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        "content-type": "application/json",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": method,
        ...(method === "tools/call" ? { "mcp-name": String(params.name) } : {}),
        authorization: `Bearer ${bearer}`,
      },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {
              name: "synthetic-native-analytics",
              version: "1",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
    });
    expect(response.statusCode).toBe(200);
    return response.json() as Json;
  }
  const call = (name: string, args: Json = {}, bearer = token) =>
    rpc(
      "tools/call",
      { name, arguments: { projectId: project.projectId, ...args } },
      bearer,
    );
  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_ANALYTICS: "true",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_MCP_OAUTH: "true",
      ORBIT_MCP_GATEWAY: "true",
      ORBIT_MCP_CIMD_HOSTS: "client.test",
    }))
      vi.stubEnv(key, value);
    setEntitlementsResolver(() => ({
      ...defaultEntitlements(),
      modulesAllowed: new Set(["analytics"]),
    }));
    config = loadConfig();
    api = await buildServer(undefined, { cimdFetch });
    await api.listen({ port: 0, host: "127.0.0.1" });
    gateway = await buildMcpServer({
      cimdFetch,
      jwksUrl: `http://127.0.0.1:${(api.server.address() as { port: number }).port}/api/auth/jwks`,
    });
    project = await createAdsProject({ app: api, enabled: false });
    foreign = await createAdsProject({ enabled: false });
    for (const p of [project, foreign]) {
      await p.run((tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: p.workspaceId,
            projectId: p.projectId,
            moduleId: "analytics",
            enabled: true,
            moduleVersion: "0.1.0",
          },
        }),
      );
      const site = await p.run((tx) =>
        createSite(tx, p.owner, {
          name: "Synthetic analytics site",
          allowedOrigins: ["https://analytics.invalid"],
          enabled: true,
        }),
      );
      remote.sites.set(site.id, {
        ...site,
        workspaceId: p.workspaceId,
        projectId: p.projectId,
        configVersion: 1,
        validUntil: new Date(Date.now() + 900000),
      });
      if (p === project) siteId = site.id;
      else foreignId = site.id;
    }
    for (const [id, scope] of [
      [client, scopes],
      [limitedClient, "openid email profile offline_access orbit:read"],
    ] as const) {
      const flow = await driver.connect({
        clientId: id,
        scope,
        consent: { scopes: scope.split(" ") },
      });
      const response = await driver.exchange(flow, { client_id: id });
      expect(response.statusCode).toBe(200);
      if (id === client) token = response.json().access_token;
      else limitedToken = response.json().access_token;
    }
  }, 180000);
  afterAll(async () => {
    await gateway?.close();
    await api?.close();
    if (project)
      await authDb.mcpGrantEvent.deleteMany({
        where: { userId: project.viewer.userId },
      });
    await project?.cleanup();
    await foreign?.cleanup();
    await authDb.oauthClient.deleteMany({
      where: { clientId: { in: [client, limitedClient] } },
    });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
    await closeDatabase();
  });
  it("advertises read-only tools with explicit initially ungranted content scope", async () => {
    const result = await rpc("tools/list", {});
    const tools = result.result.tools as Json[];
    expect(analyticsTools).toHaveLength(required.length + storedReads.length);
    for (const name of [...required, ...storedReads]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool, name).toBeDefined();
      expect(tool!.annotations.readOnlyHint).toBe(true);
      expect(tool!._meta.securitySchemes).toEqual([
        { type: "oauth2", scopes: ["orbit:read", "orbit:analytics.read"] },
      ]);
      expect(tool!.inputSchema.additionalProperties).toBe(false);
      expect(tool!.inputSchema.required).toContain("projectId");
      expect(tool!.outputSchema.additionalProperties).toBe(false);
    }
    expect(lacksModuleConsent(["analytics"], new Set(["orbit:read"]))).toBe(
      true,
    );
    expect(
      lacksModuleConsent(
        ["analytics"],
        new Set(["orbit:read", "orbit:analytics.read"]),
      ),
    ).toBe(false);
  });
  it("reads every authorized surface with provenance and no action approval", async () => {
    const before = await project.run((tx) =>
      tx.entity.count({ where: { kind: "action_requests" } }),
    );
    for (const name of required) {
      const response = await call(
        name,
        name === "analytics_sites_list" || name === "analytics_sync_status"
          ? {}
          : { siteId },
      );
      expect(response.result.isError, name).not.toBe(true);
      const output = response.result.structuredContent.result;
      expect(output.source, name).toBe("orbit-native");
      expect(output).toHaveProperty("metricDefinition");
      expect(output).toHaveProperty("dataThrough");
      expect(output).toHaveProperty("quality");
    }
    expect(
      await project.run((tx) =>
        tx.entity.count({ where: { kind: "action_requests" } }),
      ),
    ).toBe(before);
  });
  it("returns the same v2 facts through REST and MCP", async () => {
    const metricDefinition = "orbit-native-v2";
    for (const [name, path] of [
      ["analytics_overview", "report"],
      ["analytics_realtime", "realtime"],
    ] as const) {
      const response = await project.call(
        "viewer",
        "GET",
        `/analytics/sites/${siteId}/${path}?metricDefinition=${metricDefinition}`,
      );
      expect(response.statusCode).toBe(200);
      const output = (await call(name, { siteId, metricDefinition })).result
        .structuredContent.result;
      expect(output).toEqual(response.json());
      expect(output).toMatchObject({
        metricDefinition,
        metrics: sessionQualityFixtureMetrics,
      });
    }
    const quality = await project.call(
      "viewer",
      "GET",
      `/analytics/sites/${siteId}/data-quality?metricDefinition=${metricDefinition}`,
    );
    expect(quality.statusCode).toBe(200);
    const report = (
      await call("analytics_data_quality", { siteId, metricDefinition })
    ).result.structuredContent.result;
    expect(report).toEqual(quality.json());
    expect(report).toMatchObject({
      metricDefinition,
      qualityDefinition: "orbit-data-quality-v1",
      days: [{ date: "2026-12-01", status: "observed_zero" }],
    });
  });
  it("returns saved Matomo facts and guarded comparison consistently in REST and MCP", async () => {
    const dataset = {
      datasetKind: "marketing",
      connectionId: remote.matomoConnector,
      externalSiteId: "2",
      timezone: "UTC",
      startDate: "2026-12-01",
      endDate: "2026-12-01",
      segment: "organic_search",
    };
    for (const [tool, suffix, args] of [
      ["analytics_matomo_datasets", "matomo-reports/datasets", {}],
      ["analytics_matomo_reports", "matomo-reports", dataset],
      ["analytics_provider_comparison", "provider-comparison", dataset],
    ] as const) {
      const http = await project.call(
        "viewer",
        "GET",
        `/analytics/sites/${siteId}/${suffix}?${new URLSearchParams(args)}`,
      );
      expect(http.statusCode, suffix + " " + http.body).toBe(200);
      const mcp = (await call(tool, { siteId, ...args })).result;
      expect(mcp.isError, JSON.stringify(mcp)).not.toBe(true);
      expect(mcp.structuredContent.result).toEqual(http.json());
      if (tool === "analytics_matomo_reports")
        expect(http.json()).toMatchObject({
          segment: "organic_search",
          rows: [{ metrics: { pageviews: 21 } }],
        });
      if (tool === "analytics_provider_comparison")
        expect(http.json()).toMatchObject({
          metricDefinition: "orbit-provider-comparison-v2",
          segment: "organic_search",
        });
    }
    const denied = await call(
      "analytics_matomo_datasets",
      { siteId },
      limitedToken,
    );
    expect(denied.result.structuredContent.code).toBe("INSUFFICIENT_SCOPE");
    expect(
      (
        await call("analytics_provider_comparison", {
          siteId: foreignId,
          ...dataset,
        })
      ).result.isError,
    ).toBe(true);
  });
  it("keeps exact currency values, evidence and cohort metrics identical in REST and MCP", async () => {
    const selection = {
      conversionDefinition: "orbit-conversions-v2",
      conversionClass: "macro",
      conversionSource: "server_confirmed",
      outcomeKind: "payment_completed",
      goalId: randomUUID(),
    };
    const path = `/analytics/sites/${siteId}/conversions`;
    const response = await project.call(
      "viewer",
      "GET",
      `${path}?${new URLSearchParams(selection)}`,
    );
    expect(response.statusCode).toBe(200);
    const tool = await call("analytics_conversions", { siteId, ...selection });
    expect(tool.result.isError).not.toBe(true);
    expect(tool.result.structuredContent.result).toEqual(response.json());
    expect(response.json()).toMatchObject({
      conversionDefinition: selection.conversionDefinition,
      conversionBreakdown: conversionBreakdownFixture,
    });
    expect(
      (await project.call("viewer", "GET", `${path}?conversionClass=macro`))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call("analytics_conversions", {
          siteId,
          conversionClass: "macro",
        })
      ).result.isError,
    ).toBe(true);
    expect(
      (
        await call(
          "analytics_conversions",
          { siteId, ...selection },
          limitedToken,
        )
      ).result.structuredContent.code,
    ).toBe("INSUFFICIENT_SCOPE");
  });
  it("shares versioned attribution between REST and both MCP campaign tools", async () => {
    const selection = {
      metricDefinition: "orbit-attribution-v1",
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      model: "first_touch",
      campaignId: randomUUID(),
      macroGoalId: randomUUID(),
    };
    const path = `/analytics/sites/${siteId}/attribution`;
    const rest = await project.call(
      "viewer",
      "GET",
      `${path}?${new URLSearchParams(selection)}`,
    );
    expect(rest.statusCode).toBe(200);
    for (const name of ["analytics_attribution", "analytics_campaigns"]) {
      const mcp = (await call(name, { siteId, ...selection })).result;
      expect(mcp.isError).not.toBe(true);
      expect(mcp.structuredContent.result).toEqual(rest.json());
      expect(rest.json()).toMatchObject({
        model: "first_touch",
        rows: [
          {
            grossPaidByCurrency: [
              { currency: "KWD", amountMinor: "1299", minorUnitExponent: 3 },
            ],
          },
        ],
      });
    }
    const reads = remote.reads;
    expect(
      (
        await call(
          "analytics_attribution",
          { siteId, ...selection },
          limitedToken,
        )
      ).result.structuredContent.code,
    ).toBe("INSUFFICIENT_SCOPE");
    expect(
      (await call("analytics_attribution", { siteId: foreignId, ...selection }))
        .result.isError,
    ).toBe(true);
    expect(
      (await project.call("viewer", "GET", `${path}?startDate=2026-12-01`))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call("analytics_campaigns", {
          siteId,
          ...selection,
          filterCampaign: "legacy-choice",
        })
      ).result.isError,
    ).toBe(true);
    expect(remote.reads).toBe(reads);
  });
  it("refuses missing consent, foreign site and extra tenant arguments before report reads", async () => {
    const reads = remote.reads;
    const denied = await call("analytics_overview", { siteId }, limitedToken);
    expect(denied.result.structuredContent.code).toBe("INSUFFICIENT_SCOPE");
    expect(
      (await call("analytics_overview", { siteId: foreignId })).result.isError,
    ).toBe(true);
    const extra = await call("analytics_overview", {
      siteId,
      workspaceId: foreign.workspaceId,
    });
    expect(extra.result?.isError).toBe(true);
    expect(remote.reads).toBe(reads);
  });
  it("fails closed after module revocation", async () => {
    await project.run((tx) =>
      tx.projectModule.updateMany({
        where: { moduleId: "analytics" },
        data: { enabled: false },
      }),
    );
    try {
      const denied = await call("analytics_overview", { siteId });
      expect(denied.error?.code).toBe(-32602);
    } finally {
      await project.run((tx) =>
        tx.projectModule.updateMany({
          where: { moduleId: "analytics" },
          data: { enabled: true },
        }),
      );
    }
  });
});
