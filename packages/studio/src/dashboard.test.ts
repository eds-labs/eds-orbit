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
