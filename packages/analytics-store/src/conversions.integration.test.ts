import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import {
  createAnalyticsStore,
  migrateAnalyticsStore,
  comparisonPeriod,
  reportInputSchema,
  type AnalyticsScope,
  type SanitizedEvent,
  type GoalDefinition,
  type AnalyticsSite,
} from "./index.ts";
import { materializeConversion } from "./conversion-materialization.ts";
import {
  AnalyticsBusinessConflict,
  scopedBrowserId,
} from "./business-observation.ts";
const enabled = process.env.ORBIT_ANALYTICS_DB_TEST === "1";
describe.skipIf(!enabled)("versioned conversions and ordered funnels", () => {
  let admin: Client,
    db: Client,
    report: ReturnType<typeof createAnalyticsStore>,
    worker: ReturnType<typeof createAnalyticsStore>,
    ingest: ReturnType<typeof createAnalyticsStore>,
    provision: ReturnType<typeof createAnalyticsStore>;
  let scope: AnalyticsScope;
  let workerUrl: string;
  const suffix = randomBytes(6).toString("hex"),
    name = "orbit_analytics_test_" + suffix;
  const roles: string[] = [];
  beforeAll(async () => {
    const base = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
    if (
      base.hostname !== "127.0.0.1" ||
      base.port !== "55432" ||
      !/^\/orbit_test_[a-z0-9_]+$/.test(base.pathname)
    )
      throw new Error("ISOLATED_LOCAL_TEST_DATABASE_REQUIRED");
    const adminUrl = new URL(base);
    adminUrl.pathname = "/postgres";
    admin = new Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
    const databaseUrl = new URL(base);
    databaseUrl.pathname = "/" + name;
    await migrateAnalyticsStore(databaseUrl.toString());
    db = new Client({ connectionString: databaseUrl.toString() });
    await db.connect();
    const make = async (kind: string) => {
      const role = "analytics_reporttest_" + kind + "_" + suffix;
      roles.push(role);
      const password = randomBytes(24).toString("hex");
      await admin.query(
        `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
      );
      await admin.query(`GRANT orbit_analytics_${kind} TO "${role}"`);
      const url = new URL(databaseUrl);
      url.username = role;
      url.password = password;
      if (kind === "worker") workerUrl = url.toString();
      return createAnalyticsStore(url.toString());
    };
    ingest = await make("ingest");
    report = await make("report");
    worker = await make("worker");
    provision = await make("provision");
  });
  afterAll(async () => {
    await Promise.all([
      report?.close(),
      worker?.close(),
      provision?.close(),
      ingest?.close(),
    ]);
    await db?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
      for (const role of roles)
        await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    scope = {
      workspaceId: randomUUID(),
      projectId: randomUUID(),
      siteId: randomUUID(),
    };
    await provision.provisionSite(
      {
        id: scope.siteId,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        trackingId: randomUUID(),
        allowedOrigins: ["https://example.test"],
        consentRequired: true,
        enabled: true,
        retentionDays: 730,
        configVersion: 1,
        validUntil: new Date(Date.now() + 900000),
        timezone: "Europe/Berlin",
      },
      0,
    );
  });

  const goal = (
    match: string,
    extra: Partial<GoalDefinition> = {},
  ): GoalDefinition => ({
    id: randomUUID(),
    revision: 1,
    name: match,
    kind: "event",
    match,
    category: "custom",
    enabled: true,
    requireServer: false,
    ...extra,
  });
  async function configure(
    goals: GoalDefinition[],
    funnels: NonNullable<AnalyticsSite["funnels"]> = [],
  ) {
    const current = (await provision.getSite(scope))!;
    await provision.provisionSite(
      { ...current, goals, funnels, configVersion: current.configVersion + 1 },
      current.configVersion,
    );
    // Synthetic historical observation windows let deterministic fixtures exercise the real worker.
    await db.query(
      "UPDATE analytics.goal_windows SET starts_at='2024-01-01' WHERE site_id=$1 AND ends_at IS NULL",
      [scope.siteId],
    );
    await db.query(
      "UPDATE analytics.funnel_windows SET starts_at='2024-01-01' WHERE site_id=$1 AND ends_at IS NULL",
      [scope.siteId],
    );
    return (await provision.getSite(scope))!;
  }
  function event(
    name: string,
    at: string,
    sessionId?: string,
    extra: Partial<SanitizedEvent> = {},
  ): SanitizedEvent {
    return {
      id: randomUUID(),
      type: "event",
      name,
      occurredAt: at,
      url: "https://example.test/",
      source: "browser",
      ...(sessionId ? { sessionId } : {}),
      ...extra,
    };
  }
  async function seed(events: SanitizedEvent[]) {
    for (const e of events) {
      await db.query(
        "INSERT INTO analytics.dedupe(workspace_id,project_id,site_id,event_id) VALUES($1,$2,$3,$4)",
        [scope.workspaceId, scope.projectId, scope.siteId, e.id],
      );
      await db.query(
        "INSERT INTO analytics.inbox(workspace_id,project_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)",
        [scope.workspaceId, scope.projectId, scope.siteId, e.id, e],
      );
    }
    await worker.processPending(100);
  }
  const range = { startDate: "2024-03-31", endDate: "2024-03-31" };
  it("materializes immutable facts, exact session denominators and separate currency sums with first-session attribution", async () => {
    const signup = goal("registration", { category: "registration" }),
      purchase = goal("purchase", {
        category: "purchase",
        requireServer: true,
        currency: "EUR",
      });
    await configure([signup, purchase]);
    const a = randomUUID(),
      b = randomUUID();
    await seed([
      event("registration", "2024-03-31T10:00:00Z", a, {
        campaign: { source: "google", medium: "organic", name: "spring" },
      }),
      event("purchase", "2024-03-31T10:01:00Z", a, {
        source: "server",
        conversion: { key: randomUUID(), amountMinor: 1234, currency: "EUR" },
      }),
      event("purchase", "2024-03-31T10:02:00Z", a, {
        source: "server",
        conversion: { key: randomUUID(), amountMinor: 250, currency: "JPY" },
      }),
      event("purchase", "2024-03-31T10:03:00Z", b, {
        source: "server",
        conversion: { key: randomUUID(), amountMinor: 1234, currency: "KWD" },
      }),
      event("purchase", "2024-03-31T10:04:00Z", b),
    ]);
    const r = await report.readConversions(scope, range);
    expect(r.totals).toMatchObject({
      conversions: 4,
      convertedSessions: 2,
      conversionRate: 1,
      unvaluedConversions: 1,
      currencyMismatchConversions: 2,
    });
    expect(r.totals.revenueByCurrency).toEqual([
      { currency: "EUR", amountMinor: 1234, minorUnitExponent: 2 },
      { currency: "JPY", amountMinor: 250, minorUnitExponent: 0 },
      { currency: "KWD", amountMinor: 1234, minorUnitExponent: 3 },
    ]);
    expect(r.quality.reasons).toContain("CONVERSION_CURRENCY_MISMATCH");
    const organic = await report.readConversions(scope, {
      ...range,
      filters: { source: "organic_search" },
    });
    expect(organic.totals.conversions).toBe(3);
    const campaign = await report.readReport(scope, {
      ...range,
      dimension: "campaign",
    });
    expect(campaign.rows.find((x) => x.key === "spring")?.conversions).toBe(3);
    await expect(
      report.readConversions({ ...scope, workspaceId: randomUUID() }, range),
    ).rejects.toThrow("ANALYTICS_SITE_NOT_FOUND");
    await worker.processPending(100);
    expect(
      (await report.readConversions(scope, range)).totals.conversions,
    ).toBe(4);
  });
  it("deduplicates authenticated business keys across new event IDs and survives worker restart", async () => {
    const purchase = goal("purchase", {
      category: "purchase",
      requireServer: true,
    });
    const site = await configure([purchase]);
    const e = event("purchase", new Date().toISOString(), randomUUID(), {
      source: "server",
      conversion: { key: randomUUID(), amountMinor: 100, currency: "EUR" },
    });
    expect(await ingest.enqueue(site, [e, { ...e, id: randomUUID() }])).toEqual(
      { accepted: 1, duplicates: 1 },
    );
    expect(await ingest.enqueue(site, [e])).toEqual({
      accepted: 0,
      duplicates: 1,
    });
    await worker.close();
    worker = createAnalyticsStore(workerUrl);
    await worker.processPending(100);
    const today = new Date().toISOString().slice(0, 10);
    expect(
      (
        await report.readConversions(scope, {
          startDate: today,
          endDate: today,
          timezone: "UTC",
        })
      ).totals.conversions,
    ).toBe(1);
    expect(
      (
        await db.query(
          "SELECT count(*)::int n FROM analytics.conversion_keys WHERE site_id=$1",
          [scope.siteId],
        )
      ).rows[0].n,
    ).toBe(1);
  });
  it("reports strictly ordered session funnels within the window and honest unknown identity", async () => {
    const one = goal("registration"),
      two = goal("download");
    const funnel = {
      id: randomUUID(),
      revision: 1,
      name: "Activation",
      enabled: true,
      windowSeconds: 60,
      steps: [
        { goalId: one.id, goalRevision: 1 },
        { goalId: two.id, goalRevision: 1 },
      ],
    };
    await configure([one, two], [funnel]);
    const a = randomUUID(),
      b = randomUUID(),
      c = randomUUID(),
      d = randomUUID();
    await seed([
      event("registration", "2024-03-31T10:00:00Z", a),
      event("download", "2024-03-31T10:00:30Z", a),
      event("download", "2024-03-31T10:00:00Z", b),
      event("registration", "2024-03-31T10:00:30Z", b),
      event("registration", "2024-03-31T10:00:00Z", c),
      event("download", "2024-03-31T10:01:01Z", c),
      event("registration", "2024-03-31T10:00:00Z", d),
      event("download", "2024-03-31T10:00:00Z", d),
    ]);
    const r = await report.readFunnels(scope, range);
    expect(r.funnels[0]).toMatchObject({
      entrants: 4,
      completed: 1,
      completionRate: 0.25,
    });
    await seed([event("registration", "2024-03-31T11:00:00Z")]);
    const unknown = await report.readFunnels(scope, range);
    expect(unknown.funnels[0]).toMatchObject({
      completed: 1,
      completionRate: null,
      unknownIdentityConversions: 1,
    });
    expect(unknown.quality.reasons).toContain("FUNNEL_IDENTIFIERS_INCOMPLETE");
  });
  it("preserves revision history through removal and does not retroactively label old observations", async () => {
    const g = goal("registration");
    await configure([g]);
    await seed([event("registration", "2024-03-31T10:00:00Z", randomUUID())]);
    const current = (await provision.getSite(scope))!;
    await expect(
      provision.provisionSite(
        {
          ...current,
          goals: [{ ...g, match: "changed" }],
          configVersion: current.configVersion + 1,
        },
        current.configVersion,
      ),
    ).rejects.toThrow("ANALYTICS_DEFINITION_REVISION_CONFLICT");
    await provision.provisionSite(
      { ...current, goals: [], configVersion: current.configVersion + 1 },
      current.configVersion,
    );
    const removed = (await provision.getSite(scope))!;
    await expect(
      provision.provisionSite(
        {
          ...removed,
          goals: [{ ...g, match: "changed" }],
          configVersion: removed.configVersion + 1,
        },
        removed.configVersion,
      ),
    ).rejects.toThrow("ANALYTICS_DEFINITION_REVISION_CONFLICT");
    await provision.provisionSite(
      {
        ...removed,
        goals: [{ ...g, revision: 2, match: "changed" }],
        configVersion: removed.configVersion + 1,
      },
      removed.configVersion,
    );
    await seed([event("changed", "2024-03-31T11:00:00Z", randomUUID())]);
    expect((await report.readConversions(scope, range)).goals).toMatchObject([
      { goalId: g.id, goalRevision: 1, conversions: 1 },
    ]);
  });
  it("keeps accepted raw data and durable conversion work when materialization fails, then recovers exactly once", async () => {
    const g = goal("purchase", { category: "purchase", requireServer: true });
    await configure([g]);
    await db.query(
      "CREATE FUNCTION analytics.fail_conversion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic materialization failure';END $$",
    );
    await db.query(
      "CREATE TRIGGER fail_conversion BEFORE INSERT ON analytics.conversion_facts FOR EACH ROW EXECUTE FUNCTION analytics.fail_conversion()",
    );
    try {
      await seed([
        event("purchase", "2024-03-31T10:00:00Z", randomUUID(), {
          source: "server",
          conversion: { key: randomUUID(), amountMinor: 100, currency: "EUR" },
        }),
      ]);
      const pending = await report.readConversions(scope, range);
      expect(pending.totals.conversions).toBeNull();
      expect(pending.totals.revenueByCurrency).toEqual([]);
      expect(pending.quality.reasons).toContain("CONVERSIONS_PENDING");
      expect(
        (
          await db.query(
            "SELECT count(*)::int n FROM analytics.events WHERE site_id=$1",
            [scope.siteId],
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (
          await db.query(
            "SELECT count(*)::int n FROM analytics.inbox WHERE site_id=$1",
            [scope.siteId],
          )
        ).rows[0].n,
      ).toBe(0);
    } finally {
      await db.query(
        "DROP TRIGGER fail_conversion ON analytics.conversion_facts",
      );
      await db.query("DROP FUNCTION analytics.fail_conversion()");
    }
    await db.query(
      "UPDATE analytics.derived_dirty SET available_at=now() WHERE site_id=$1",
      [scope.siteId],
    );
    await worker.processPending(100);
    expect(
      (await report.readConversions(scope, range)).totals.conversions,
    ).toBe(1);
    await worker.processPending(100);
    expect(
      (await report.readConversions(scope, range)).totals.conversions,
    ).toBe(1);
  });
  it("never double-sums an event value across overlapping goals and refuses unsafe numeric totals", async () => {
    const one = goal("purchase", { category: "purchase", requireServer: true }),
      two = goal("purchase", { category: "purchase", requireServer: true });
    await configure([one, two]);
    await seed([
      event("purchase", "2024-03-31T10:00:00Z", randomUUID(), {
        source: "server",
        conversion: {
          key: randomUUID(),
          amountMinor: Number.MAX_SAFE_INTEGER,
          currency: "EUR",
        },
      }),
    ]);
    const first = await report.readConversions(scope, range);
    expect(first.totals.conversions).toBe(2);
    expect(first.totals.revenueByCurrency[0].amountMinor).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    await seed([
      event("purchase", "2024-03-31T10:01:00Z", randomUUID(), {
        source: "server",
        conversion: { key: randomUUID(), amountMinor: 1, currency: "EUR" },
      }),
    ]);
    await expect(report.readConversions(scope, range)).rejects.toThrow(
      "ANALYTICS_AMOUNT_RANGE_EXCEEDED",
    );
  });
  it("matches exact sanitized URL goals and scopes goal-selected row counts", async () => {
    const url = goal("https://example.test/thank-you", {
        kind: "url",
        category: "registration",
      }),
      download = goal("download", { category: "download" }),
      click = goal("store_click", { category: "store_click" });
    await configure([url, download, click]);
    const session = randomUUID();
    await seed([
      event("", "2024-03-31T10:00:00Z", session, {
        type: "pageview",
        name: undefined,
        url: "https://example.test/thank-you",
      }),
      event("download", "2024-03-31T10:01:00Z", session),
      event("store_click", "2024-03-31T10:02:00Z", session),
      event("", "2024-03-31T10:03:00Z", session, {
        type: "pageview",
        name: undefined,
        url: "https://example.test/thank-you-other",
      }),
    ]);
    const all = await report.readConversions(scope, range);
    expect(all.totals.conversions).toBe(3);
    const selected = await report.readConversions(scope, {
      ...range,
      dimension: "event",
      goalId: download.id,
    });
    expect(selected.totals.conversions).toBe(1);
    expect(selected.metrics.conversions).toBe(1);
    expect(selected.rows.find((r) => r.key === "download")?.conversions).toBe(
      1,
    );
    expect(
      selected.rows.find((r) => r.key === "store_click")?.conversions,
    ).toBe(0);
    expect(
      (await report.readConversions(scope, { ...range, goalId: randomUUID() }))
        .totals.conversions,
    ).toBeNull();
  });
  it("keeps earlier viable steps when a later event matches multiple funnel goals at once", async () => {
    const one = goal("registration"),
      two = goal("registration");
    const f = {
      id: randomUUID(),
      revision: 1,
      name: "Repeated observation",
      enabled: true,
      windowSeconds: 60,
      steps: [
        { goalId: one.id, goalRevision: 1 },
        { goalId: two.id, goalRevision: 1 },
      ],
    };
    await configure([one, two], [f]);
    const sid = randomUUID();
    await seed([
      event("registration", "2024-03-31T10:00:00Z", sid),
      event("registration", "2024-03-31T10:00:30Z", sid),
    ]);
    expect((await report.readFunnels(scope, range)).funnels[0]).toMatchObject({
      entrants: 1,
      completed: 1,
      completionRate: 1,
    });
  });

  it("attributes same-origin AP02 outcomes through direct visits using only retained browser evidence", async () => {
    const payment = goal("payment_completed", {
      kind: "business",
      classification: "macro",
      category: "purchase",
      requireServer: true,
    });
    const duplicatePaymentGoal = { ...payment, id: randomUUID() };
    const signupClick = goal("signup_click", { classification: "micro" });
    const withGoals = await configure([
      payment,
      duplicatePaymentGoal,
      signupClick,
    ]);
    const origin = "https://example.test";
    const siblingOrigin = "https://www.example.test";
    const newsletter = {
      id: randomUUID(),
      source: "news",
      medium: "email",
      name: "family-update",
      channel: "email" as const,
    };
    const retargeting = {
      id: randomUUID(),
      source: "search",
      medium: "cpc",
      name: "family-offer",
      channel: "paid_search" as const,
    };
    const currentSite = await provision.provisionSite(
      {
        ...withGoals,
        configVersion: withGoals.configVersion + 1,
        allowedOrigins: [origin, siblingOrigin],
        attributionInternalHosts: ["return.example.net"],
        campaignCatalog: [
          { ...newsletter, landing: `${origin}/` },
          { ...retargeting, landing: `${origin}/` },
        ],
      },
      withGoals.configVersion,
    );
    expect(
      (await ingest.lookupSite(currentSite.trackingId))?.campaignCatalog,
    ).toEqual(currentSite.campaignCatalog);
    const visitorId = scopedBrowserId(scope, origin, "visitor", randomUUID());
    const first = scopedBrowserId(scope, origin, "session", randomUUID());
    const later = scopedBrowserId(scope, origin, "session", randomUUID());
    const start = Date.now();
    const iso = (delta: number) => new Date(start + delta).toISOString();
    function observation(
      offset: number,
      sessionId: string,
      sessionSequence: number,
      extra: Partial<SanitizedEvent> = {},
    ) {
      return event("signup_click", iso(offset), sessionId, {
        id: scopedBrowserId(scope, origin, "event", randomUUID()),
        url: `${origin}/`,
        source: "browser",
        visitorId,
        observationVersion: 2,
        attributionVersion: 1,
        conversionEligible: true,
        sessionSequence,
        ...extra,
      });
    }
    const initial = observation(-86_400_000, first, 1, {
      type: "pageview",
      attributionEntry: true,
      campaignV2: newsletter,
      campaignEvidence: "matched",
      geography: { country: "DE", region: "DE-BY", source: "local_geoip" },
    });
    const direct = observation(-3000, later, 1, {
      type: "pageview",
      attributionEntry: true,
    });
    const internal = observation(-2500, later, 2, {
      type: "pageview",
      attributionEntry: true,
      referrer: "https://return.example.net:8443/return",
      campaignV2: retargeting,
      campaignEvidence: "matched",
    });
    const sibling = observation(-2000, later, 3, {
      url: `${siblingOrigin}/`,
      type: "pageview",
      attributionEntry: true,
      referrer: "https://www.google.com/",
    });
    const anchor = observation(-1000, later, 4, { url: `${origin}/app/` });
    const outside = observation(300, later, 5, {
      type: "pageview",
      attributionEntry: true,
      referrer: "https://www.tiktok.com/",
    });
    // Reverse delivery order, navigation without entry, and scoped host filtering are intentional.
    await ingest.enqueue(currentSite, [
      anchor,
      sibling,
      internal,
      direct,
      initial,
      outside,
    ]);
    const makePayment = (currency: string, amountMinor: number, proof = true) =>
      event("payment_completed", iso(500), undefined, {
        url: `${origin}/`,
        source: "server",
        businessVersion: 2,
        conversion: { key: randomUUID(), currency, amountMinor },
        ...(proof && {
          browserContext: { eventId: anchor.id, origin, boundAt: iso(100) },
        }),
      });
    const usd = makePayment("USD", 1299);
    const kwd = makePayment("KWD", 800);
    const unlinked = makePayment("USD", 900, false);
    await ingest.enqueue(currentSite, [usd, kwd, unlinked]);
    expect(
      await ingest.enqueue(currentSite, [{ ...usd, id: randomUUID() }]),
    ).toEqual({ accepted: 0, duplicates: 1 });
    const dateRange = {
      startDate: iso(-86_400_000).slice(0, 10),
      endDate: iso(500).slice(0, 10),
      timezone: "UTC",
    };
    const pending = await report.readAttribution(scope, dateRange);
    expect(pending.quality).toMatchObject({
      status: "partial",
      pendingEvents: 9,
    });
    await worker.processPending(100);
    const read = (
      model: "first_touch" | "last_non_direct" | "session_source",
    ) =>
      report.readAttribution(scope, {
        ...dateRange,
        model,
        macroGoalId: payment.id,
      });
    const initialLast = await read("last_non_direct");
    expect(
      initialLast.rows.find(({ key }) => key === newsletter.id),
    ).toMatchObject({
      visitors: 1,
      sessions: 2,
      pageviews: 3,
      microConversions: 1,
      macroConversions: 2,
      macroConversionRate: 0.5,
      grossPaidByCurrency: [
        { currency: "KWD", amountMinor: "800", minorUnitExponent: 3 },
        { currency: "USD", amountMinor: "1299", minorUnitExponent: 2 },
      ],
    });
    expect(initialLast.quality.unattributedConfirmedOutcomes).toBe(1);
    expect(
      initialLast.rows.find(({ key }) => key === "unknown")?.macroConversions,
    ).toBe(1);
    expect(
      (await read("session_source")).rows.find(
        ({ key }) => key === newsletter.id,
      )?.macroConversions,
    ).toBe(0);
    const geo = await report.readAttribution(scope, {
      ...dateRange,
      dimension: "region",
    });
    expect(geo.rows.find(({ key }) => key === "DE-BY")).toMatchObject({
      pageviews: 1,
    });
    expect(geo.quality.unknownGeographyEvents).toBeGreaterThan(0);

    const late = observation(-1500, later, 6, {
      type: "pageview",
      attributionEntry: true,
      campaignV2: retargeting,
      campaignEvidence: "matched",
    });
    await ingest.enqueue(currentSite, [late]);
    expect((await read("last_non_direct")).quality.reasons).toContain(
      "PENDING_EVENTS",
    );
    await worker.processPending(100);
    expect(
      (await read("last_non_direct")).rows.find(
        ({ key }) => key === retargeting.id,
      )?.macroConversions,
    ).toBe(2);
    expect(
      (await read("first_touch")).rows.find(({ key }) => key === newsletter.id)
        ?.macroConversions,
    ).toBe(2);
    expect(
      (await read("session_source")).rows.find(
        ({ key }) => key === retargeting.id,
      ),
    ).toBeUndefined();

    const conflict = observation(-1200, later, 7, {
      visitorId: scopedBrowserId(scope, origin, "visitor", randomUUID()),
    });
    await ingest.enqueue(currentSite, [conflict]);
    await worker.processPending(100);
    expect((await read("last_non_direct")).quality).toMatchObject({
      ambiguousIdentityEvents: 6,
      unattributedConfirmedOutcomes: 3,
    });
    const unrelated = { ...scope, siteId: randomUUID() };
    await provision.provisionSite(
      {
        ...currentSite,
        id: unrelated.siteId,
        trackingId: randomUUID(),
        configVersion: 1,
      },
      0,
    );
    expect(await report.readAttribution(unrelated, dateRange)).toMatchObject({
      rows: [],
      dataThrough: null,
      quality: { status: "empty" },
    });
    await db.query(
      "DELETE FROM analytics.events WHERE site_id=$1 AND event_id=$2",
      [scope.siteId, anchor.id],
    );
    expect(
      (await read("last_non_direct")).quality.unattributedConfirmedOutcomes,
    ).toBe(3);
  });

  it("verifies a closed cost cohort only when no later outcome credits its campaign touch", async () => {
    const payment = goal("payment_completed", {
      kind: "business",
      classification: "macro",
      category: "purchase",
      requireServer: true,
    });
    const site = await configure([payment]);
    const origin = site.allowedOrigins[0];
    const campaign = {
      id: randomUUID(),
      name: "closed-campaign",
      channel: "paid_search",
    };
    const day = new Date(Date.now() - 45 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const start = Date.parse(`${day}T08:00:00Z`);
    const visitorId = scopedBrowserId(scope, origin, "visitor", randomUUID());
    async function store(event: Record<string, unknown>, at: number) {
      await db.query(
        `INSERT INTO analytics.events VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          scope.workspaceId,
          scope.projectId,
          scope.siteId,
          event.id,
          new Date(at),
          new Date(at),
          {
            ...event,
            occurredAt: new Date(at).toISOString(),
            url: `${origin}/`,
          },
        ],
      );
    }
    async function confirmedOutcome(at: number, entryFromCampaign: boolean) {
      const proof = scopedBrowserId(scope, origin, "event", randomUUID());
      const sessionId = scopedBrowserId(scope, origin, "session", randomUUID());
      await store(
        {
          id: proof,
          type: "pageview",
          source: "browser",
          observationVersion: 2,
          attributionVersion: 1,
          attributionEntry: true,
          conversionEligible: true,
          visitorId,
          sessionId,
          sessionSequence: 1,
          attributionAcquisition: {
            channel: entryFromCampaign ? "paid_search" : "direct",
          },
          ...(entryFromCampaign && {
            campaignV2: campaign,
            campaignEvidence: "matched",
          }),
        },
        at,
      );
      const id = randomUUID();
      await store(
        {
          id,
          type: "event",
          source: "server",
          name: "payment_completed",
          businessVersion: 2,
          conversionCurrencyExponent: 2,
          conversion: { key: randomUUID(), amountMinor: 100, currency: "EUR" },
          browserContext: {
            eventId: proof,
            origin,
            boundAt: new Date(at + 1000).toISOString(),
          },
        },
        at + 2000,
      );
      await worker.scoped(scope, (client) => materializeConversion(client, id));
    }
    const query = {
      startDate: day,
      endDate: day,
      timezone: "UTC",
      campaignId: campaign.id,
      macroGoalId: payment.id,
    };
    await confirmedOutcome(start, true);
    expect(await report.readAttribution(scope, query)).toMatchObject({
      quality: {
        samePeriodConfirmedAcquisition: true,
        paidRevenueComplete: true,
      },
      rows: [{ macroConversions: 1 }],
    });
    await confirmedOutcome(start + 2 * 86_400_000, false);
    expect(await report.readAttribution(scope, query)).toMatchObject({
      quality: { samePeriodConfirmedAcquisition: false },
      rows: [{ macroConversions: 1 }],
    });
  });

  it("keeps legacy or unknown campaign evidence out of observed direct traffic", async () => {
    const site = (await provision.getSite(scope))!;
    const now = new Date().toISOString();
    const origin = site.allowedOrigins[0];
    const outsideCatalogue = randomUUID();
    const entry = (extra: Partial<SanitizedEvent> = {}) =>
      event("sample", now, undefined, {
        id: scopedBrowserId(scope, origin, "event", randomUUID()),
        url: `${origin}/`,
        source: "browser",
        observationVersion: 2,
        attributionVersion: 1,
        attributionEntry: true,
        type: "pageview",
        ...extra,
      });
    await ingest.enqueue(site, [
      entry(),
      entry({ attributionVersion: undefined, attributionEntry: undefined }),
      entry({
        campaignV2: { id: outsideCatalogue, channel: "email" },
        campaignEvidence: "matched",
      }),
      entry({ campaignEvidence: "invalid" }),
      entry({ referrer: "https://google.com.referrer.invalid/" }),
    ]);
    await worker.processPending(100);
    const result = await report.readAttribution(scope, {
      startDate: now.slice(0, 10),
      endDate: now.slice(0, 10),
      timezone: "UTC",
      dimension: "source",
    });
    expect(result.quality).toMatchObject({
      historicalBrowserEvents: 1,
      observedEvents: 4,
      unknownAcquisitionEvents: 2,
      unknownCampaignEntries: 1,
      invalidCampaignEntries: 1,
    });
    expect(result.rows.map(({ key, pageviews }) => [key, pageviews])).toEqual([
      ["unknown", 2],
      ["direct", 1],
      ["referral", 1],
    ]);
  });

  it("keeps a unique confirmed outcome across overlapping goals, replays and conflicting payloads", async () => {
    const first = goal("payment_completed", {
      kind: "business",
      classification: "macro",
      category: "purchase",
      requireServer: true,
    });
    const second = goal("payment_completed", {
      kind: "business",
      classification: "macro",
      category: "purchase",
      requireServer: true,
    });
    const observed = goal("payment_completed", { classification: "micro" });
    const site = await configure([first, second, observed]);
    const origin = "https://example.test";
    const reference = randomUUID();
    const sessionId = scopedBrowserId(scope, origin, "session", randomUUID());
    const visitorId = scopedBrowserId(scope, origin, "visitor", randomUUID());
    const anchor = event(
      "payment_completed",
      new Date().toISOString(),
      sessionId,
      {
        id: scopedBrowserId(scope, origin, "event", reference),
        visitorId,
        observationVersion: 2,
        sessionSequence: 1,
        conversionEligible: true,
      },
    );
    await ingest.enqueue(site, [anchor]);
    const boundAt = new Date(Date.now() + 200).toISOString();
    const business = event(
      "payment_completed",
      new Date(Date.now() + 500).toISOString(),
      undefined,
      {
        source: "server",
        businessVersion: 2,
        conversion: { key: randomUUID(), amountMinor: 1299, currency: "KWD" },
        browserContext: { eventId: anchor.id, origin, boundAt },
      },
    );
    expect(await ingest.enqueue(site, [business])).toEqual({
      accepted: 1,
      duplicates: 0,
    });
    expect(
      await ingest.enqueue(site, [{ ...business, id: randomUUID() }]),
    ).toEqual({ accepted: 0, duplicates: 1 });
    await expect(
      ingest.enqueue(site, [
        {
          ...business,
          id: randomUUID(),
          conversion: { ...business.conversion!, amountMinor: 1300 },
        },
      ]),
    ).rejects.toBeInstanceOf(AnalyticsBusinessConflict);
    await expect(
      ingest.enqueue(site, [
        {
          ...business,
          conversion: { ...business.conversion!, key: randomUUID() },
        },
      ]),
    ).rejects.toBeInstanceOf(AnalyticsBusinessConflict);
    await worker.processPending(100);
    const rows = await report.scoped(
      scope,
      async (c) =>
        (
          await c.query(
            `SELECT event_id, session_id, visitor_id, value_minor::text, currency, currency_exponent, business_version, outcome_kind, definition_snapshot->>'classification' classification
        FROM analytics.conversion_facts ORDER BY classification, goal_id`,
          )
        ).rows,
    );
    expect(rows.filter((r) => r.business_version === 2)).toEqual([
      {
        event_id: business.id,
        session_id: sessionId,
        visitor_id: visitorId,
        value_minor: "1299",
        currency: "KWD",
        currency_exponent: 3,
        business_version: 2,
        outcome_kind: "payment_completed",
        classification: "macro",
      },
      {
        event_id: business.id,
        session_id: sessionId,
        visitor_id: visitorId,
        value_minor: "1299",
        currency: "KWD",
        currency_exponent: 3,
        business_version: 2,
        outcome_kind: "payment_completed",
        classification: "macro",
      },
    ]);
    expect(rows.filter((r) => r.business_version === null)).toEqual([
      {
        event_id: anchor.id,
        session_id: sessionId,
        visitor_id: visitorId,
        value_minor: null,
        currency: null,
        currency_exponent: null,
        business_version: null,
        outcome_kind: null,
        classification: "micro",
      },
    ]);
    expect(
      await report.scoped(
        { ...scope, siteId: randomUUID() },
        async (c) =>
          (await c.query("SELECT * FROM analytics.conversion_facts")).rowCount,
      ),
    ).toBe(0);
  });

  it("reports exact unique outcomes and matched v2 browser cohorts by class, goal, source and currency", async () => {
    const macro = goal("payment_completed", {
      kind: "business",
      classification: "macro",
      category: "purchase",
      requireServer: true,
    });
    const overlapping = { ...macro, id: randomUUID() };
    const micro = goal("registration_requested", { classification: "micro" });
    const site = await configure([macro, overlapping, micro]);
    const now = new Date();
    const origin = "https://example.test";
    const anchor = (conversionEligible: boolean) =>
      event(
        "registration_requested",
        now.toISOString(),
        scopedBrowserId(scope, origin, "session", randomUUID()),
        {
          id: scopedBrowserId(scope, origin, "event", randomUUID()),
          visitorId: scopedBrowserId(scope, origin, "visitor", randomUUID()),
          observationVersion: 2,
          sessionSequence: 1,
          ...(conversionEligible && { conversionEligible: true }),
          campaign: { source: "google", medium: "organic", name: "launch" },
        },
      );
    const linked = anchor(true);
    await ingest.enqueue(site, [linked, anchor(true), anchor(false)]);
    const pay = (
      amountMinor: number,
      currency: string,
      browserContext?: SanitizedEvent["browserContext"],
    ) =>
      event(
        "payment_completed",
        new Date(now.getTime() + 500).toISOString(),
        undefined,
        {
          source: "server",
          businessVersion: 2,
          conversion: { key: randomUUID(), amountMinor, currency },
          ...(browserContext && { browserContext }),
        },
      );
    const one = pay(1234, "EUR", {
      eventId: linked.id,
      origin,
      boundAt: new Date(now.getTime() + 200).toISOString(),
    });
    const two = pay(880, "JPY");
    await ingest.enqueue(site, [one, two]);
    expect(await ingest.enqueue(site, [{ ...one, id: randomUUID() }])).toEqual({
      accepted: 0,
      duplicates: 1,
    });
    await worker.processPending(100);

    const date = now.toISOString().slice(0, 10);
    const period = { startDate: date, endDate: date, timezone: "UTC" };
    const versioned = {
      ...period,
      conversionDefinition: "orbit-conversions-v2" as const,
    };
    const data = await report.readConversions(scope, {
      ...versioned,
      dimension: "source",
    });
    expect(data.metricDefinition).toBe("orbit-native-v2");
    expect(data.conversionBreakdown).toMatchObject({
      outcomes: 5,
      goalMatches: 7,
      byClass: {
        macro: {
          outcomes: 2,
          goalMatches: 4,
          eligibleSessions: 2,
          convertedSessions: 1,
          conversionRate: 0.5,
        },
        micro: {
          outcomes: 3,
          goalMatches: 3,
          eligibleSessions: 3,
          convertedSessions: 3,
          conversionRate: 1,
        },
        legacy: { outcomes: null, conversionRate: null },
      },
      bySource: {
        server_confirmed: 2,
        browser_observed: 3,
        server_observed: 0,
      },
      byCategory: {
        purchase: {
          macro: { outcomes: 2, conversionRate: 0.5 },
          micro: { outcomes: null },
        },
        custom: { micro: { outcomes: 3, conversionRate: 1 } },
      },
      confirmedAttributionComplete: false,
      unattributedConfirmedOutcomes: 1,
      grossPaidByCurrency: [
        { currency: "EUR", amountMinor: "1234", minorUnitExponent: 2 },
        { currency: "JPY", amountMinor: "880", minorUnitExponent: 0 },
      ],
      orderValueByCurrency: [],
    });
    expect(data.goals.find((entry) => entry.goalId === macro.id)).toMatchObject(
      {
        classification: "macro",
        outcomeKind: "payment_completed",
        measurement: { outcomes: 2, convertedSessions: 1 },
      },
    );
    expect(data.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "organic_search", conversions: 4 }),
        expect.objectContaining({ key: "unassigned", conversions: 1 }),
      ]),
    );
    const filtered = await report.readConversions(scope, {
      ...versioned,
      conversionClass: "macro",
      conversionSource: "server_confirmed",
      goalId: macro.id,
      goalRevision: 1,
      outcomeKind: "payment_completed",
      filters: { source: "organic_search" },
      comparison: "previous",
    });
    expect(filtered.conversionBreakdown).toMatchObject({
      outcomes: 1,
      goalMatches: 1,
      unattributedConfirmedOutcomes: 0,
      byClass: { macro: { conversionRate: 0.5 } },
    });
    expect(
      filtered.comparison?.conversionBreakdown?.byClass.macro.conversionRate,
    ).toBeNull();
    const legacy = await report.readConversions(scope, period);
    expect(legacy.totals.conversions).toBe(3);
    expect(legacy.quality.coverage.totalEvents).toBe(3);
    expect(legacy.goals.map((entry) => entry.goalId)).toEqual([micro.id]);
    expect(legacy.conversionDefinition).toBeUndefined();
  });

  it("counts unmapped accepted business outcomes once without creating a matching fact", async () => {
    const site = await configure([goal("registration_completed")]);
    const registration = event(
      "registration_completed",
      new Date().toISOString(),
      undefined,
      {
        source: "server",
        businessVersion: 2,
        conversion: { key: randomUUID() },
      },
    );
    await ingest.enqueue(site, [registration]);
    expect(await worker.processBatch(scope)).toEqual({
      processed: 1,
      failed: 0,
      unmappedBusinessConversions: 1,
    });
    expect(await worker.processBatch(scope)).toEqual({
      processed: 0,
      failed: 0,
    });
    expect(
      await report.scoped(scope, async (c) => ({
        retained: (await c.query("SELECT event_id FROM analytics.events"))
          .rowCount,
        matched: (
          await c.query("SELECT event_id FROM analytics.conversion_facts")
        ).rowCount,
      })),
    ).toEqual({ retained: 1, matched: 0 });
  });

  it("defers attribution while the accepted browser observation is in the inbox and ignores unauthorized references", async () => {
    const registration = goal("registration_completed", {
      kind: "business",
      classification: "macro",
      category: "registration",
      requireServer: true,
    });
    const site = await configure([registration]);
    const origin = "https://example.test";
    const reference = randomUUID();
    const sessionId = scopedBrowserId(scope, origin, "session", randomUUID());
    const anchor = event("start", new Date().toISOString(), sessionId, {
      id: scopedBrowserId(scope, origin, "event", reference),
      visitorId: scopedBrowserId(scope, origin, "visitor", randomUUID()),
      observationVersion: 2,
      sessionSequence: 1,
      conversionEligible: true,
    });
    await ingest.enqueue(site, [anchor]);
    await db.query(
      "UPDATE analytics.inbox SET available_at=now()+interval '1 minute' WHERE event_id=$1",
      [anchor.id],
    );
    const boundAt = new Date(Date.now() + 200).toISOString();
    const business = event(
      "registration_completed",
      new Date(Date.now() + 500).toISOString(),
      undefined,
      {
        source: "server",
        businessVersion: 2,
        conversion: { key: randomUUID() },
        browserContext: { eventId: anchor.id, origin, boundAt },
      },
    );
    const unrelated = {
      ...business,
      id: randomUUID(),
      conversion: { key: randomUUID() },
      browserContext: {
        eventId: scopedBrowserId(
          scope,
          "https://outside.test",
          "event",
          reference,
        ),
        origin,
        boundAt,
      },
    };
    await ingest.enqueue(site, [business, unrelated]);
    expect(await worker.processBatch(scope)).toEqual({
      processed: 2,
      failed: 0,
    });
    const readFacts = () =>
      report.scoped(
        scope,
        async (c) =>
          (
            await c.query(
              "SELECT event_id, session_id FROM analytics.conversion_facts ORDER BY session_id NULLS FIRST",
            )
          ).rows,
      );
    expect(await readFacts()).toEqual([
      { event_id: unrelated.id, session_id: null },
    ]);
    await db.query(
      "UPDATE analytics.inbox SET available_at=now() WHERE event_id=$1",
      [anchor.id],
    );
    await db.query(
      "UPDATE analytics.derived_dirty SET available_at=now() WHERE event_id=$1",
      [business.id],
    );
    expect(await worker.processBatch(scope)).toEqual({
      processed: 1,
      failed: 0,
    });
    expect(await readFacts()).toEqual([
      { event_id: unrelated.id, session_id: null },
      { event_id: business.id, session_id: sessionId },
    ]);
  });
});
