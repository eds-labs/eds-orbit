import { describe, expect, it } from "vitest";
import {
  createDashboardInstance,
  dashboardRegistry,
  dashboardWidgetFilters,
  dashboardWidgetRegistry,
  getDashboard,
  getDashboardWidget,
  migrateHomeDashboard,
  standardDashboardLayout,
  seoDashboardWidgetIds,
  analyticsDashboardWidgetIds,
  validateDashboardLayout,
} from "./dashboard.ts";

describe("Studio dashboard contract", () => {
  it("registers uniquely named dashboards and validates every default", () => {
    expect(new Set(dashboardRegistry.map(({ id }) => id)).size).toBe(
      dashboardRegistry.length,
    );
    expect(new Set(dashboardWidgetRegistry.map(({ id }) => id)).size).toBe(
      dashboardWidgetRegistry.length,
    );
    for (const widget of dashboardWidgetRegistry)
      expect(widget.dashboards.every((id) => getDashboard(id))).toBe(true);
    for (const { id } of dashboardRegistry) {
      expect(
        validateDashboardLayout(id, standardDashboardLayout(id)),
      ).toMatchObject({ ok: true });
    }
  });

  it("registers the SEO dashboard with all twelve widgets and keeps Home placement optional", () => {
    const seo = standardDashboardLayout("seo.overview");
    expect(seo.sections[0]?.widgets.map(({ widgetId }) => widgetId)).toEqual(
      seoDashboardWidgetIds,
    );
    expect(seoDashboardWidgetIds).toHaveLength(12);
    expect(
      standardDashboardLayout("orbit.home").sections[0]?.widgets.some(
        ({ widgetId }) => seoDashboardWidgetIds.includes(widgetId),
      ),
    ).toBe(false);
    for (const id of seoDashboardWidgetIds) {
      expect(getDashboardWidget(id)?.dashboards).toEqual([
        "orbit.home",
        "seo.overview",
      ]);
      expect(getDashboardWidget(id)?.permission).toBe(
        id === "seo.provider-usage" ? "seo.manage" : "seo.read",
      );
    }
  });

  it("maps legacy sizes, preserves order and absent definitions, and honors null and empty", () => {
    expect(migrateHomeDashboard(null)).toBeNull();
    expect(migrateHomeDashboard([])?.sections[0]?.widgets).toEqual([]);
    const home = migrateHomeDashboard([
      { id: "removed.example", size: "wide" },
      { id: "work.overview", size: "compact" },
    ])!;
    expect(
      home.sections[0]?.widgets.map(({ id, width }) => [id, width]),
    ).toEqual([
      ["removed.example", 6],
      ["work.overview", 3],
    ]);
    expect(
      validateDashboardLayout(home.dashboardId, home, "stored"),
    ).toMatchObject({ ok: true });
    expect(validateDashboardLayout(home.dashboardId, home)).toMatchObject({
      ok: false,
    });
  });

  it("supports repeatable charts but rejects duplicate IDs and single-use widgets", () => {
    const layout = standardDashboardLayout("marketing.overview");
    const widgets = layout.sections[0]!.widgets;
    const second = createDashboardInstance(
      getDashboardWidget("marketing.matomo")!,
      "second",
    );
    widgets.push({
      ...second,
      config: { period: "28d", variant: "bar", filterMode: "own" },
    });
    expect(validateDashboardLayout(layout.dashboardId, layout)).toMatchObject({
      ok: true,
    });
    widgets.push(second);
    expect(validateDashboardLayout(layout.dashboardId, layout)).toMatchObject({
      ok: false,
    });
    widgets.pop();
    widgets.push(
      createDashboardInstance(
        getDashboardWidget("marketing.overview")!,
        "another",
      ),
    );
    expect(validateDashboardLayout(layout.dashboardId, layout)).toMatchObject({
      ok: false,
    });
  });

  it("rejects unregistered options, executable fields and foreign dashboard assignments", () => {
    const layout = standardDashboardLayout("support.overview");
    const bad = layout.sections[0]!.widgets[0]!;
    expect(
      validateDashboardLayout(layout.dashboardId, {
        ...layout,
        filters: { period: "7d" },
      }).ok,
    ).toBe(false);
    bad.config = { refreshSeconds: 300 };
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
    Object.assign(bad, {
      config: { url: "https://example.invalid", filterMode: "own" },
    });
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
    Object.assign(bad, { widgetId: "purchasing.open-orders", config: {} });
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
  });

  it("applies shared filters only to compatible widgets configured to inherit", () => {
    const chart = createDashboardInstance(
      getDashboardWidget("marketing.matomo")!,
      "chart",
    );
    const settings = { period: "7d", metric: "pageviews" } as const;
    expect(dashboardWidgetFilters(chart, settings)).toEqual(settings);
    expect(
      dashboardWidgetFilters(
        { ...chart, config: { filterMode: "own", period: "28d" } },
        settings,
      ),
    ).toEqual({ period: "28d" });
    expect(
      dashboardWidgetFilters(
        { ...chart, widgetId: "support.overview" },
        settings,
      ),
    ).toEqual({});
  });
});

describe("Analytics dashboard configuration", () => {
  it("keeps licensed analytics widgets optional on Home and allows repeated site widgets", () => {
    expect(analyticsDashboardWidgetIds).toHaveLength(11);
    const home = standardDashboardLayout("orbit.home");
    expect(
      home.sections[0]!.widgets.some((entry) =>
        entry.widgetId.startsWith("analytics."),
      ),
    ).toBe(false);
    const definition = getDashboardWidget("analytics.visitors")!;
    expect(definition.permission).toBe("analytics.read");
    expect(definition.resourceSelector?.path).toBe(
      "/projects/{projectId}/analytics/sites",
    );
    home.sections[0]!.widgets.push(
      createDashboardInstance(definition, "site-a"),
      createDashboardInstance(definition, "site-b"),
    );
    expect(validateDashboardLayout("orbit.home", home).ok).toBe(true);
  });
  it("validates exact custom date ranges and rejects unsupported site selection", () => {
    const layout = standardDashboardLayout("analytics.overview");
    const entry = layout.sections[0]!.widgets[0]!;
    entry.config = {
      siteId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      filterMode: "own",
      period: "custom",
      startDate: "2024-01-01",
      endDate: "2024-12-31",
    };
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(true);
    entry.config.endDate = "2025-01-01";
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
    entry.config.endDate = "2024-02-30";
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
    entry.config.endDate = "2023-12-31";
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
    delete entry.config.endDate;
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
    const legacy = standardDashboardLayout("marketing.overview");
    legacy.sections[0]!.widgets[0]!.config.siteId =
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    expect(validateDashboardLayout(legacy.dashboardId, legacy).ok).toBe(false);
  });
  it("inherits custom dates only when supported and retains own site/range", () => {
    const entry = createDashboardInstance(
      getDashboardWidget("analytics.trend")!,
      "trend",
    );
    const filters = {
      period: "custom",
      startDate: "2026-03-29",
      endDate: "2026-03-30",
    } as const;
    expect(dashboardWidgetFilters(entry, filters)).toEqual(filters);
    entry.config = { filterMode: "own", period: "7d" };
    expect(dashboardWidgetFilters(entry, filters)).toEqual({ period: "7d" });
    const legacy = createDashboardInstance(
      getDashboardWidget("marketing.matomo")!,
      "legacy",
    );
    expect(dashboardWidgetFilters(legacy, filters)).toEqual({});
  });
  it("limits 30 second refresh to the realtime widget", () => {
    const layout = standardDashboardLayout("analytics.overview");
    const widgets = layout.sections[0]!.widgets;
    widgets.find(
      (entry) => entry.widgetId === "analytics.active",
    )!.config.refreshSeconds = 30;
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(true);
    widgets.find(
      (entry) => entry.widgetId === "analytics.visitors",
    )!.config.refreshSeconds = 30;
    expect(validateDashboardLayout(layout.dashboardId, layout).ok).toBe(false);
  });
});
