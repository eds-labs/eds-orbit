import {
  readOrganicGoalRates,
  summarizeOrganicGoals,
} from "./matomo-organic-goals.ts";
import {
  matomoDataCoverage,
  matomoSyncJob,
  matomoSyncStatus,
  requestMatomoSync,
  runScheduledMatomo,
} from "./matomo-sync.ts";
import { matomoDateWindow, matomoWindowDates } from "./matomo-sync-data.ts";
import { matomoSyncProposal } from "./matomo-mcp.ts";
import { decideActionRequest } from "../../../platform/governance/action-requests.ts";
import {
  configureMatomoSchedule,
  matomoImportDays,
  matomoSearchImportDays,
} from "./matomo-schedule.ts";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import {
  createClient,
  scoped,
  closeDatabase,
  type PrismaClient,
} from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { create, data, encrypt, entity, update } from "../../../shared.ts";
import { analyze } from "../pipeline/workflow.ts";
import { readImportedMatomoSummary } from "./seo-summary.ts";
vi.mock("./matomo-rate.ts", () => ({ takeMatomoSlot: async () => undefined }));
const transport = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock(
  import("../../../../../../packages/connectors/src/matomo.ts"),
  async (original) => {
    const actual = await original();
    return {
      ...actual,
      createMatomoClient: (options) => ({
        ...actual.createMatomoClient(options),
        report: transport.report,
      }),
    };
  },
);
import { ConnectorError } from "../../../../../../packages/connectors/src/http.ts";
import { matomoGoogleSearchReport } from "../../../../../../packages/connectors/src/matomo.ts";
import {
  importMatomoReport,
  normalizeMatomoReport,
  readMatomoTrend,
  matomoDayInterval,
  matomoImportInput,
  type MatomoImportInput,
  type MatomoSnapshot,
} from "./matomo.ts";
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const snapshot = (
  input: MatomoImportInput,
  payload: unknown,
): MatomoSnapshot => ({
  source: "matomo",
  siteId: input.siteId,
  method: input.method,
  period: "day",
  date: input.date,
  siteTimezone: input.siteTimezone,
  ...(input.segment ? { segment: input.segment } : {}),
  fetchedAt: new Date().toISOString(),
  data: payload as MatomoSnapshot["data"],
  complete: false,
  limit: 1000,
  goalsConfigured: null,
});
describe("Matomo schedule calendar days", () => {
  it("weights search goal rates by visits and withholds undefined or incomplete rates", () => {
    const goals = [{ id: 1, name: "Signup" }];
    const first = [
      { date: "a", goalId: null, count: 2 },
      { date: "a", goalId: 1, count: 1 },
    ];
    const second = [
      { date: "b", goalId: null, count: 8 },
      { date: "b", goalId: 1, count: 1 },
    ];
    expect(
      summarizeOrganicGoals(goals, ["a", "b"], [...first, ...second])[0]?.rate,
    ).toBe(0.2);
    expect(summarizeOrganicGoals(goals, ["a", "b"], first)[0]?.rate).toBeNull();
    expect(
      summarizeOrganicGoals(goals, ["a"], [...first, ...first])[0]?.rate,
    ).toBeNull();
    expect(
      summarizeOrganicGoals(
        goals,
        ["a"],
        first.map((row) => ({ ...row, count: 0 })),
      )[0],
    ).toMatchObject({ rate: null, visits: 0, coveredDays: 1 });
  });
  it("limits historic selections to exact completed site days", () => {
    const now = new Date("2026-03-29T22:30:00Z");
    for (const days of [7, 28, 90, 180, 365] as const) {
      const window = matomoDateWindow(now, "Europe/Berlin", {
        days,
        mode: "historical",
      });
      expect(window.endDate).toBe("2026-03-29");
      expect(matomoWindowDates(window)).toHaveLength(days);
    }
  });
  it("does not skip yesterday after a short daylight-saving day", () => {
    expect(
      matomoImportDays(new Date("2026-03-29T22:30:00Z"), "Europe/Berlin"),
    ).toEqual(["2026-03-29", "2026-03-30"]);
  });
  it("rechecks seven closed dates for delayed Search Console data across a month boundary", () => {
    expect(matomoSearchImportDays("2026-11-03")).toEqual([
      "2026-10-27",
      "2026-10-28",
      "2026-10-29",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
  });
});
describe("Matomo report normalization", () => {
  const input: MatomoImportInput = {
    connectorId: randomUUID(),
    siteId: 17,
    date: "2026-03-29",
    siteTimezone: "Europe/Berlin",
    currency: "EUR",
    method: "VisitsSummary.get",
  };
  it("uses site-local 23/25-hour DST intervals", () => {
    const spring = matomoDayInterval("2026-03-29", "Europe/Berlin"),
      fall = matomoDayInterval("2026-10-25", "Europe/Berlin");
    expect(Date.parse(spring.periodEnd) - Date.parse(spring.periodStart)).toBe(
      23 * 3600000,
    );
    expect(Date.parse(fall.periodEnd) - Date.parse(fall.periodStart)).toBe(
      25 * 3600000,
    );
    expect(spring.periodStart).toBe("2026-03-28T23:00:00.000Z");
  });
  it("preserves missing versus zero and never relabels actions as clicks or revenue as spend", () => {
    const [row] = normalizeMatomoReport(
      input,
      snapshot(input, { nb_visits: 0, nb_actions: 32, revenue: "1.25" }),
    );
    expect(row).toMatchObject({
      sessions: 0,
      conversions: null,
      clicks: null,
      costMicros: null,
      revenueMicros: 1250000,
      sampleSize: 0,
      synthetic: false,
      complete: false,
    });
  });
  it("keeps outbound link actions apart from search clicks and preserves measured zeros", () => {
    const actions = { ...input, method: "Actions.get" as const };
    const [row] = normalizeMatomoReport(
      actions,
      snapshot(actions, { nb_pageviews: "24", nb_outlinks: 0 }),
    );
    expect(row).toMatchObject({
      pageviews: 24,
      outlinkClicks: 0,
      clicks: null,
      impressions: null,
      sessions: null,
    });
  });
  it("aggregates Google Web Search rows without retaining keyword labels", () => {
    const search: MatomoImportInput = {
      ...input,
      method: matomoGoogleSearchReport,
    };
    const [row] = normalizeMatomoReport(
      search,
      snapshot(search, [
        { label: "private search term", nb_impressions: 100, nb_clicks: "6" },
        { label: "second term", nb_impressions: "20", nb_clicks: 0 },
      ]),
    );
    expect(row).toMatchObject({
      impressions: 120,
      clicks: 6,
      sessions: null,
      sampleSize: 120,
      complete: false,
    });
    expect(JSON.stringify(row)).not.toContain("private search term");
    expect(row?.accountId).toContain(matomoGoogleSearchReport);
  });
  it("keeps an absent search metric unknown and an empty provider report empty", () => {
    const search: MatomoImportInput = {
      ...input,
      method: matomoGoogleSearchReport,
    };
    const [row] = normalizeMatomoReport(
      search,
      snapshot(search, [{ nb_impressions: 0, nb_clicks: 0 }, { nb_clicks: 0 }]),
    );
    expect(row).toMatchObject({
      impressions: null,
      clicks: 0,
      sampleSizeMissing: true,
    });
    expect(normalizeMatomoReport(search, snapshot(search, []))).toEqual([]);
    expect(() =>
      normalizeMatomoReport(
        search,
        snapshot(search, [
          { nb_clicks: 0, nb_impressions: Number.MAX_SAFE_INTEGER },
          { nb_impressions: 1 },
        ]),
      ),
    ).toThrow("INVALID_MATOMO_METRIC");
  });
  it("separates report denominators and strips private page URL query values", () => {
    const pages = { ...input, method: "Actions.getPageUrls" as const };
    const rows = normalizeMatomoReport(
      pages,
      snapshot(pages, [
        {
          label: "https://example.invalid/a?token=private",
          nb_visits: 3,
          nb_hits: 4,
        },
        { label: "https://example.invalid/b", nb_visits: 3, nb_hits: 4 },
      ]),
    );
    expect(rows[0]?.campaign).toBe("https://example.invalid/a");
    expect(JSON.stringify(rows)).not.toContain("private");
    expect(rows[0]?.accountId).not.toBe(rows[1]?.accountId);
  });
  it("rejects malformed dates, scope mismatches, duplicate row IDs and invalid metric values", () => {
    expect(
      matomoImportInput.safeParse({ ...input, date: "2026-02-30" }).success,
    ).toBe(false);
    expect(() =>
      normalizeMatomoReport(input, { ...snapshot(input, {}), siteId: 18 }),
    ).toThrow("MATOMO_PROVENANCE_MISMATCH");
    expect(() =>
      normalizeMatomoReport(input, snapshot(input, { nb_visits: "NaN" })),
    ).toThrow("INVALID_MATOMO_METRIC");
    const campaigns = { ...input, method: "Referrers.getCampaigns" as const };
    expect(() =>
      normalizeMatomoReport(
        campaigns,
        snapshot(campaigns, [
          { label: "same", nb_visits: 1 },
          { label: "same", nb_visits: 2 },
        ]),
      ),
    ).toThrow("DUPLICATE_MATOMO_ROW");
  });
});
describe.skipIf(!enabled)(
  "Matomo mocked report / real scoped SQL import",
  () => {
    let auth: PrismaClient,
      scope: Scope,
      input: MatomoImportInput,
      connectorId: string;
    const run = <T>(fn: Parameters<typeof scoped<T>>[2]) =>
      scoped(scope.workspaceId, scope.projectId, fn);
    async function processBatch(id: string, attempts = 1) {
      const current = await run(async (tx) => {
        const row = await entity(tx, scope, "matomo_sync_runs", id);
        if (!["queued", "retry_scheduled"].includes(data(row).status))
          return null;
        return entity(tx, scope, "jobs", data(row).currentJobId);
      });
      if (!current) return false;
      await matomoSyncJob.handler({
        scope,
        jobId: current.id,
        job: { ...data(current), attempts },
        executionMode: "test",
      });
      return true;
    }
    async function drain(id: string) {
      for (let batches = 0; batches < 100; batches++)
        if (!(await processBatch(id))) return;
      throw new Error("Matomo run did not finish");
    }
    beforeAll(() => {
      auth = createClient(process.env.TEST_AUTH_DATABASE_URL!);
      vi.stubEnv("CREDENTIAL_KEY", randomBytes(32).toString("hex"));
    });
    beforeEach(async () => {
      transport.report.mockReset();
      const user = await auth.user.create({
        data: {
          id: randomUUID(),
          name: "Synthetic Matomo owner",
          email: randomUUID() + "@example.invalid",
        },
      });
      const workspace = await auth.workspace.create({
        data: {
          name: "Synthetic Matomo imports",
          members: { create: { userId: user.id, role: "owner" } },
        },
      });
      const project = await auth.project.create({
        data: { workspaceId: workspace.id, name: "Isolated report test" },
      });
      scope = {
        workspaceId: workspace.id,
        projectId: project.id,
        userId: user.id,
        role: "owner",
      };
      connectorId = (
        await run((tx) =>
          create(tx, scope, "connectors", {
            name: "Mock Matomo",
            provider: "matomo",
            status: "read_verified",
            siteId: 17,
            baseUrl: "https://analytics.example.invalid",
            encryptedCredential: encrypt(
              randomBytes(24).toString("hex"),
              process.env.CREDENTIAL_KEY!,
            ),
          }),
        )
      ).id;
      input = {
        connectorId,
        siteId: 17,
        date: "2026-09-16",
        siteTimezone: "Europe/Berlin",
        currency: "EUR",
        method: "VisitsSummary.get",
      };
      transport.report.mockImplementation(async () =>
        snapshot(input, { nb_visits: 40, nb_uniq_visitors: 31 }),
      );
    });
    afterAll(async () => {
      await auth?.$disconnect();
      await closeDatabase();
      vi.unstubAllEnvs();
    });
    it("serves only the selected verified Matomo connector and organic segment to SEO", async () => {
      await importMatomoReport(scope, input);
      const organic = { ...input, segment: "organic_search" as const };
      transport.report.mockImplementationOnce(async () => ({
        ...snapshot(organic, {
          nb_visits: 10,
          nb_uniq_visitors: 7,
          bounce_count: 3,
          sum_visit_length: 250,
        }),
        segment: organic.segment,
      }));
      await importMatomoReport(scope, organic);
      expect(transport.report).toHaveBeenLastCalledWith(
        expect.objectContaining({ segment: "organic_search", siteId: 17 }),
      );
      const period = { startDate: input.date, endDate: input.date };
      const valid = { connectionId: connectorId, siteId: 17 };
      expect(
        await run((tx) => readImportedMatomoSummary(tx, scope, period, valid)),
      ).toMatchObject({
        available: true,
        metrics: {
          sessions: 10,
          organicVisits: 10,
          organicVisitors: 7,
          bounceRate: 0.3,
          averageVisitDuration: 25,
        },
      });
      for (const unavailable of [
        { ...valid, siteId: 18 },
        { ...valid, connectionId: randomUUID() },
      ])
        expect(
          await run((tx) =>
            readImportedMatomoSummary(tx, scope, period, unavailable),
          ),
        ).toMatchObject({ available: false, metrics: { sessions: null } });
      await run(async (tx) => {
        const row = await tx.entity.findUniqueOrThrow({
          where: { id: connectorId },
        });
        await update(tx, scope, row, { ...data(row), status: "disabled" });
      });
      expect(
        await run((tx) => readImportedMatomoSummary(tx, scope, period, valid)),
      ).toMatchObject({ available: false });
    });

    it("distinguishes all-traffic, no organic import, OAuth-independent provider denial, and recovery", async () => {
      await importMatomoReport(scope, input);
      const period = { startDate: input.date, endDate: input.date };
      const binding = { connectionId: connectorId, siteId: 17 };
      const summary = () =>
        run((tx) => readImportedMatomoSummary(tx, scope, period, binding));
      expect(await summary()).toMatchObject({
        state: "not_imported",
        available: false,
        coverage: {
          expectedDays: 1,
          importedDays: 0,
          missingDays: [input.date],
        },
        warnings: expect.arrayContaining([
          "MATOMO_ORGANIC_SCHEDULE_NOT_CONFIGURED_FOR_SITE",
        ]),
      });

      await run((tx) =>
        configureMatomoSchedule(tx, scope, {
          enabled: true,
          connectorId,
          siteId: input.siteId,
          siteTimezone: input.siteTimezone,
          currency: input.currency,
          methods: [input.method],
        }),
      );
      expect(await summary()).toMatchObject({
        state: "not_imported",
        warnings: expect.arrayContaining(["MATOMO_ORGANIC_SCHEDULE_DISABLED"]),
      });

      const organic = { ...input, segment: "organic_search" as const };
      const report = () =>
        snapshot(organic, { nb_visits: 0, nb_uniq_visitors: 0 });
      transport.report.mockResolvedValue(report());
      await importMatomoReport(scope, organic);
      expect(await summary()).toMatchObject({
        state: "no_traffic",
        metrics: { organicVisits: 0, organicVisitors: 0 },
      });

      for (const [status, state, code] of [
        [401, "auth_error", "MATOMO_AUTHENTICATION_FAILED"],
        [403, "permission_denied", "MATOMO_PERMISSION_DENIED"],
      ] as const) {
        transport.report.mockRejectedValueOnce(
          new ConnectorError(
            "PROVIDER_AUTH",
            "rejected",
            false,
            status,
            "synthetic-secret",
          ),
        );
        await expect(importMatomoReport(scope, organic)).rejects.toMatchObject({
          code,
        });
        const failed = await summary();
        expect(failed).toMatchObject({
          state,
          available: false,
          metrics: { sessions: null },
          warnings: [code],
        });
        expect(JSON.stringify(failed)).not.toContain("synthetic-secret");

        const restored = report();
        restored.fetchedAt = "2026-09-16T11:45:00Z";
        transport.report.mockResolvedValue(restored);
        expect(await importMatomoReport(scope, organic)).toMatchObject({
          unchanged: 1,
        });
        // A successful unchanged import still advances synchronization freshness.
        expect((await summary()).lastSyncedAt! > restored.fetchedAt).toBe(true);
      }
    });

    it("backfills two closed days per enabled run and preserves current landing-page and search-engine snapshots", async () => {
      const configured = {
        enabled: true,
        organicSearch: true,
        organicGoalTracking: {
          since: "2026-09-16",
          goals: [
            { id: 1, name: "Registration" },
            { id: 2, name: "Subscription" },
          ],
        },
        connectorId,
        siteId: 17,
        siteTimezone: input.siteTimezone,
        currency: input.currency,
        methods: [input.method],
      };
      await run((tx) => configureMatomoSchedule(tx, scope, configured));
      transport.report.mockImplementation(async (request) => {
        const metrics = {
          "VisitsSummary.get": {
            nb_visits: 12,
            nb_uniq_visitors: 10,
            bounce_count: 5,
            sum_visit_length: 180,
          },
          "Actions.get": { nb_pageviews: 21 },
          "Actions.getEntryPageUrls": [
            {
              url: "https://example.invalid/entry?test=private",
              entry_nb_visits: 7,
            },
          ],
          "Goals.get": {
            nb_conversions: 4,
            nb_visits_converted: request.goalId === 2 ? 0 : 3,
          },
          "Goals.getGoals": [{ idgoal: 1 }, { idgoal: 2 }],
          "Referrers.getSearchEngines": [
            {
              label: "Google",
              nb_visits: 8,
              subtable: [{ label: "query stays unimported" }],
            },
          ],
        };
        return snapshot(
          { ...input, ...request },
          metrics[request.method as keyof typeof metrics],
        );
      });
      const now = new Date("2026-09-17T12:00:00Z");
      const initial = await runScheduledMatomo(scope, now);
      expect(initial).toMatchObject({ ran: true, run: { mode: "missing" } });
      if (!initial.ran) throw new Error("Initial run was not scheduled");
      expect(transport.report).not.toHaveBeenCalled();
      await drain(initial.run.id);
      const organic = transport.report.mock.calls
        .map(([request]) => request)
        .filter((request) => request.segment === "organic_search");
      expect(new Set(organic.map((request) => request.date)).size).toBe(28);
      expect(organic).toHaveLength(28 * 5 + 2);
      const measured = await run((tx) =>
        readOrganicGoalRates(tx, scope, configured, 28, "2026-09-16"),
      );
      expect(measured).toMatchObject({
        expectedDays: 1,
        goals: [
          { id: 1, convertedVisits: 3, visits: 12, rate: 0.25, coveredDays: 1 },
          { id: 2, convertedVisits: 0, visits: 12, rate: 0, coveredDays: 1 },
        ],
      });
      expect(await runScheduledMatomo(scope, now)).toEqual({ ran: false });
      const period = { startDate: "2026-09-15", endDate: "2026-09-16" };
      const binding = { connectionId: connectorId, siteId: 17 };
      const summary = () =>
        run((tx) => readImportedMatomoSummary(tx, scope, period, binding));
      const result = await summary();
      expect(result).toMatchObject({
        state: "complete",
        coverage: { expectedDays: 2, importedDays: 2, missingDays: [] },
        metrics: {
          sessions: 24,
          organicVisitors: null,
          pageViews: 42,
          conversions: 8,
          organicConversionRate: 0.25,
        },
        landingPages: [{ page: "https://example.invalid/entry", sessions: 14 }],
        searchEngines: [{ name: "Google", sessions: 16 }],
      });
      expect(JSON.stringify(result)).not.toMatch(
        /test=private|query stays unimported/,
      );
      const landing = {
        ...input,
        method: "Actions.getEntryPageUrls",
        segment: "organic_search",
      } as const;
      transport.report.mockResolvedValueOnce(snapshot(landing, []));
      expect(await importMatomoReport(scope, landing)).toMatchObject({
        corrected: 1,
      });
      expect((await summary()).landingPages).toEqual([
        { page: "https://example.invalid/entry", sessions: 7 },
      ]);
      await importMatomoReport(scope, landing);
      expect((await summary()).landingPages).toEqual([
        { page: "https://example.invalid/entry", sessions: 14 },
      ]);

      transport.report.mockClear();
      const refresh = await runScheduledMatomo(
        scope,
        new Date("2026-09-18T00:00:00Z"),
      );
      expect(refresh).toMatchObject({
        ran: true,
        run: { mode: "incremental" },
      });
      if (!refresh.ran) throw new Error("Refresh was not scheduled");
      await drain(refresh.run.id);
      const priorHistory = new Set(
        organic
          .filter((item) => item.date < "2026-09-15")
          .map((item) => item.date),
      );
      expect(
        transport.report.mock.calls.some(
          ([request]) =>
            request.segment === "organic_search" &&
            priorHistory.has(request.date),
        ),
      ).toBe(false);
    });

    it("fills FamilyPlan site 2 from two observed days, preserves zero, and reuses SEO and Marketing reads", async () => {
      await run(async (tx) => {
        const connector = await entity(tx, scope, "connectors", connectorId);
        await update(tx, scope, connector, { ...data(connector), siteId: 2 });
        await configureMatomoSchedule(tx, scope, {
          enabled: false,
          organicSearch: true,
          connectorId,
          siteId: 2,
          siteTimezone: "Europe/Berlin",
          currency: "EUR",
          methods: ["VisitsSummary.get", "Actions.get"],
        });
      });
      const now = new Date();
      const window = matomoDateWindow(now, "Europe/Berlin", {
        days: 28,
        mode: "missing",
      });
      const days = matomoWindowDates(window);
      const payload = (method: string) => {
        if (method === "VisitsSummary.get") return { nb_visits: 3 };
        if (method === "Actions.get") return { nb_pageviews: 6 };
        if (method === "Goals.get") return { nb_conversions: 0 };
        if (method === "Goals.getGoals") return [];
        return [];
      };
      transport.report.mockImplementation(async (request) =>
        snapshot({ ...input, ...request }, payload(request.method)),
      );
      for (const date of days.slice(-2))
        await importMatomoReport(scope, {
          ...input,
          siteId: 2,
          date,
          segment: "organic_search",
        });
      const coverage = () => run((tx) => matomoDataCoverage(tx, scope, 28));
      expect((await coverage())?.organic?.importedDays).toHaveLength(2);
      expect((await coverage())?.organic?.missingDays).toHaveLength(26);

      const ctx = {
        scope,
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      };
      const request = {
        days: 28,
        mode: "missing",
        idempotencyKey: randomUUID(),
      };
      const pending = await matomoSyncProposal.tool.execute(ctx, request);
      const proposal = pending.output as {
        actionRequestId: string;
        requiresApproval: boolean;
      };
      expect(proposal.requiresApproval).toBe(true);
      expect((await run((tx) => matomoSyncStatus(tx, scope))).run).toBeNull();
      await run(async (tx) => {
        const row = await entity(
          tx,
          scope,
          "action_requests",
          proposal.actionRequestId,
        );
        await decideActionRequest(tx, scope, row.id, {
          decision: "approve",
          version: row.version,
          packageHash: data(row).packageHash,
        });
      });
      const status = () => run((tx) => matomoSyncStatus(tx, scope));
      const id = (await status()).run!.id;
      expect(
        (
          await run((tx) =>
            requestMatomoSync(tx, scope, { days: 28, mode: "missing" }, now),
          )
        ).id,
      ).toBe(id);
      await expect(
        run((tx) =>
          requestMatomoSync(tx, scope, { days: 7, mode: "historical" }, now),
        ),
      ).rejects.toMatchObject({ code: "MATOMO_SYNC_IN_PROGRESS" });
      transport.report.mockRejectedValueOnce(
        new ConnectorError("RATE_LIMITED", "rejected"),
      );
      await expect(processBatch(id)).rejects.toThrow("MATOMO_RATE_LIMITED");
      expect((await status()).run).toMatchObject({
        status: "retry_scheduled",
        processedReports: 0,
      });
      await processBatch(id, 2);
      await drain(id);
      expect((await status()).run).toMatchObject({
        status: "succeeded",
        skippedReports: 2,
      });
      expect((await status()).lastSuccessfulSyncAt).toBeTruthy();
      expect((await coverage())?.organic?.missingDays).toEqual([]);
      const seo = await run((tx) =>
        readImportedMatomoSummary(tx, scope, window, {
          connectionId: connectorId,
          siteId: 2,
        }),
      );
      expect(seo.coverage).toMatchObject({
        expectedDays: 28,
        importedDays: 28,
      });
      expect(seo.metrics.organicVisits).toBe(84);
      const marketing = await run((tx) => readMatomoTrend(tx, scope, 28));
      expect(
        marketing.items.filter(
          (row) => row.reportMethod === "VisitsSummary.get",
        ),
      ).toHaveLength(28);

      const date = days[0]!;
      transport.report.mockResolvedValueOnce(
        snapshot({ ...input, siteId: 2, date }, {}),
      );
      await importMatomoReport(scope, { ...input, siteId: 2, date });
      expect((await coverage())?.all.missingDays).toEqual([date]);
      transport.report.mockResolvedValueOnce(
        snapshot({ ...input, siteId: 2, date }, { nb_visits: 0 }),
      );
      await importMatomoReport(scope, { ...input, siteId: 2, date });
      expect((await coverage())?.all.missingDays).toEqual([]);

      await expect(
        run((tx) =>
          requestMatomoSync(
            tx,
            { ...scope, role: "viewer" },
            { days: 7, mode: "missing" },
          ),
        ),
      ).rejects.toMatchObject({ code: "OWNER_REQUIRED" });
      const foreignWorkspace = await auth.workspace.create({
        data: { name: "Other tenant" },
      });
      const foreignProject = await auth.project.create({
        data: { name: "Other project", workspaceId: foreignWorkspace.id },
      });
      const foreign = {
        ...scope,
        workspaceId: foreignWorkspace.id,
        projectId: foreignProject.id,
      };
      expect(
        await scoped(foreign.workspaceId, foreign.projectId, (tx) =>
          matomoDataCoverage(tx, foreign, 28),
        ),
      ).toBeNull();
      await auth.workspace.delete({ where: { id: foreignWorkspace.id } });
    });

    it("rechecks the connector revision before provider work", async () => {
      await run((tx) =>
        configureMatomoSchedule(tx, scope, {
          enabled: false,
          connectorId,
          siteId: input.siteId,
          siteTimezone: input.siteTimezone,
          currency: input.currency,
          methods: ["VisitsSummary.get"],
        }),
      );
      const requested = await run((tx) =>
        requestMatomoSync(tx, scope, { mode: "historical", days: 7 }),
      );
      const job = await run(async (tx) => {
        const connector = await entity(tx, scope, "connectors", connectorId);
        await update(tx, scope, connector, {
          ...data(connector),
          name: "Changed connector",
        });
        const row = await entity(tx, scope, "matomo_sync_runs", requested.id);
        return entity(tx, scope, "jobs", data(row).currentJobId);
      });
      expect(
        await matomoSyncJob.handler({
          scope,
          jobId: job.id,
          job: { ...data(job), attempts: 1 },
          executionMode: "test",
        }),
      ).toEqual({ status: "failed", errorCode: "MATOMO_SOURCE_CHANGED" });
      expect(transport.report).not.toHaveBeenCalled();
    });

    it("marks recent imported dates stale when no recent successful import is known", async () => {
      const now = Date.now();
      const date = new Date(now - 86_400_000).toISOString().slice(0, 10);
      const before = new Date(now - 2 * 86_400_000).toISOString();
      const organic = { ...input, date, segment: "organic_search" as const };
      const [metric] = normalizeMatomoReport(organic, {
        ...snapshot(organic, {
          nb_visits: 4,
          nb_uniq_visitors: 2,
          bounce_count: 1,
          sum_visit_length: 20,
        }),
        fetchedAt: before,
      });
      await run((tx) => create(tx, scope, "metrics", metric!));
      const result = await run((tx) =>
        readImportedMatomoSummary(
          tx,
          scope,
          { startDate: date, endDate: date },
          { connectionId: connectorId, siteId: input.siteId },
        ),
      );
      expect(result).toMatchObject({
        state: "stale",
        dataThrough: date,
        lastSyncedAt: before,
        metrics: { sessions: 4 },
        warnings: expect.arrayContaining(["MATOMO_DATA_STALE"]),
      });
    });

    it("serializes competing repeated imports without duplicate metric identities", async () => {
      const results = await Promise.all([
        importMatomoReport(scope, input),
        importMatomoReport(scope, input),
      ]);
      expect(results.reduce((sum, r) => sum + r.created, 0)).toBe(1);
      expect(results.reduce((sum, r) => sum + r.unchanged, 0)).toBe(1);
      expect(new Set(results.flatMap((r) => r.metricIds)).size).toBe(1);
    });
    it("imports, deduplicates a repeat, preserves correction versions and invalidates old insights", async () => {
      const first = await importMatomoReport(scope, input);
      expect(first).toMatchObject({ created: 1, unchanged: 0, corrected: 0 });
      const repeated = await importMatomoReport(scope, input);
      expect(repeated).toMatchObject({
        created: 0,
        unchanged: 1,
        corrected: 0,
      });
      const insight = await run((tx) => analyze(tx, scope));
      transport.report.mockImplementation(async () =>
        snapshot(input, { nb_visits: 45, nb_uniq_visitors: 34 }),
      );
      expect(await importMatomoReport(scope, input)).toMatchObject({
        created: 0,
        unchanged: 0,
        corrected: 1,
      });
      const metric = await run((tx) =>
        tx.entity.findUniqueOrThrow({ where: { id: first.metricIds[0]! } }),
      );
      expect(metric.version).toBe(2);
      expect(data(metric)).toMatchObject({
        sessions: 45,
        currency: "EUR",
        timezone: "Europe/Berlin",
        siteId: 17,
        reportMethod: "VisitsSummary.get",
      });
      expect(
        data(
          await run((tx) =>
            tx.entity.findUniqueOrThrow({ where: { id: insight.id } }),
          ),
        ).status,
      ).toBe("invalidated");
      expect(
        await run((tx) =>
          tx.entityVersion.count({ where: { entityId: metric.id } }),
        ),
      ).toBe(2);
    });
    it("records a new correction revision when an open summary is verified after its day closes", async () => {
      const early = "2026-09-16T10:00:00.000Z",
        late = "2026-09-17T01:00:00.000Z";
      transport.report.mockImplementation(async () => ({
        ...snapshot(input, { nb_visits: 3, nb_actions: 7 }),
        fetchedAt: early,
        complete: false,
      }));
      const first = await importMatomoReport(scope, input);
      transport.report.mockImplementation(async () => ({
        ...snapshot(input, { nb_visits: 3, nb_actions: 7 }),
        fetchedAt: late,
        complete: true,
      }));
      expect(await importMatomoReport(scope, input)).toMatchObject({
        created: 0,
        corrected: 1,
        unchanged: 0,
      });
      const metric = await run((tx) =>
        entity(tx, scope, "metrics", first.metricIds[0]!),
      );
      expect(metric.version).toBe(2);
      expect(data(metric)).toMatchObject({
        complete: true,
        providerFetchedAt: late,
        sessions: 3,
      });
      expect(await importMatomoReport(scope, input)).toMatchObject({
        corrected: 0,
        unchanged: 1,
      });
    });

    it("reports an unavailable Google search report without writing metrics or exposing provider details", async () => {
      const search: MatomoImportInput = {
        ...input,
        method: matomoGoogleSearchReport,
      };
      transport.report.mockRejectedValue(
        new ConnectorError(
          "REPORT_UNAVAILABLE",
          "rejected",
          false,
          200,
          "private provider details",
        ),
      );
      await expect(importMatomoReport(scope, search)).rejects.toMatchObject({
        code: "MATOMO_SEARCH_REPORT_UNAVAILABLE",
        status: 502,
      });
      expect(await run((tx) => readMatomoTrend(tx, scope))).toEqual({
        items: [],
        truncated: false,
      });
    });
    it("reads corrected daily search totals for the chart and excludes detailed and synthetic rows", async () => {
      const search: MatomoImportInput = {
        ...input,
        method: matomoGoogleSearchReport,
      };
      await importMatomoReport(scope, input);
      transport.report.mockResolvedValue(
        snapshot(search, [
          { label: "first query", nb_impressions: 14, nb_clicks: 1 },
        ]),
      );
      const first = await importMatomoReport(scope, search);
      expect(first.created).toBe(1);
      transport.report.mockResolvedValue(
        snapshot(search, [
          { label: "second query", nb_impressions: 16, nb_clicks: 2 },
        ]),
      );
      const revised = await importMatomoReport(scope, search);
      expect(revised).toMatchObject({
        corrected: 1,
        metricIds: first.metricIds,
      });
      await run(async (tx) => {
        await create(tx, scope, "metrics", {
          source: "matomo",
          synthetic: false,
          reportMethod: "Actions.getPageUrls",
        });
        await create(tx, scope, "metrics", {
          source: "matomo",
          synthetic: true,
          reportMethod: "Actions.get",
        });
        const chart = await readMatomoTrend(tx, scope);
        expect(chart.truncated).toBe(false);
        expect(chart.items).toHaveLength(2);
        expect(chart.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              reportMethod: input.method,
              sessions: 40,
            }),
            expect.objectContaining({
              reportMethod: search.method,
              impressions: 16,
              clicks: 2,
              sessions: null,
            }),
          ]),
        );
        expect(JSON.stringify(chart)).not.toMatch(/query|providerFetchedAt/);
      });
    });
    it("refuses connector/site/role mismatch before the report read", async () => {
      await expect(
        importMatomoReport({ ...scope, role: "viewer" }, input),
      ).rejects.toThrow("OWNER_REQUIRED");
      await expect(
        importMatomoReport(scope, { ...input, siteId: 18 }),
      ).rejects.toThrow("MATOMO_CONNECTOR_SCOPE");
      expect(transport.report).not.toHaveBeenCalled();
    });
    it("fences a connector permission change during the external read", async () => {
      transport.report.mockImplementation(async () => {
        await run(async (tx) => {
          const c = await tx.entity.findUniqueOrThrow({
            where: { id: connectorId },
          });
          await update(tx, scope, c, { ...data(c), status: "disabled" });
        });
        return snapshot(input, { nb_visits: 40 });
      });
      await expect(importMatomoReport(scope, input)).rejects.toThrow(
        "CONNECTOR_CHANGED",
      );
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "metrics" } })),
      ).toBe(0);
    });
    it("treats no configured goals as unavailable conversions and preserves known zero otherwise", async () => {
      input = { ...input, method: "Goals.get" };
      transport.report.mockImplementation(async (request) =>
        snapshot(
          { ...input, method: request.method },
          request.method === "Goals.getGoals"
            ? []
            : { nb_conversions: 0, revenue: 0 },
        ),
      );
      const result = await importMatomoReport(scope, input);
      const metric = await run((tx) =>
        tx.entity.findUniqueOrThrow({ where: { id: result.metricIds[0]! } }),
      );
      expect(data(metric)).toMatchObject({
        conversions: null,
        revenueMicros: null,
        goalsConfigured: false,
      });
      transport.report.mockImplementation(async (request) =>
        snapshot(
          { ...input, method: request.method },
          request.method === "Goals.getGoals"
            ? [{ idgoal: 1, name: "Synthetic goal" }]
            : { nb_conversions: 0, revenue: 0 },
        ),
      );
      await importMatomoReport(scope, input);
      expect(
        data(
          await run((tx) =>
            tx.entity.findUniqueOrThrow({ where: { id: metric.id } }),
          ),
        ),
      ).toMatchObject({
        conversions: 0,
        revenueMicros: 0,
        goalsConfigured: true,
      });
    });
    it("prevents insights from adding site totals to campaign/page report denominators", async () => {
      await importMatomoReport(scope, input);
      input = { ...input, method: "Referrers.getCampaigns" };
      transport.report.mockImplementation(async () =>
        snapshot(input, [{ label: "Synthetic campaign", nb_visits: 20 }]),
      );
      await importMatomoReport(scope, input);
      await expect(run((tx) => analyze(tx, scope))).rejects.toThrow(
        "METRIC_DIMENSIONS_MUST_MATCH",
      );
      expect(
        data(await run((tx) => analyze(tx, scope, "Synthetic campaign"))),
      ).toMatchObject({ sessions: 20, status: "hypothesis" });
    });
  },
);
