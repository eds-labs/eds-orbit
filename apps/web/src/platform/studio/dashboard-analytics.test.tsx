import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  DashboardFilterOptions,
  DashboardProperties,
} from "./dashboard-designer-options";
import { dashboardDesignerText } from "./dashboard-designer-text";
import {
  createDashboardInstance,
  getDashboardWidget,
} from "../../../../../packages/studio/src/dashboard";
vi.mock("@/components/workspace-context", () => ({
  useWorkspace: () => ({ project: { id: "current" } }),
}));
const resource = vi.hoisted(() => ({
  path: "/projects/current/analytics/sites",
  data: {
    sites: [
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Current site" },
    ],
  },
  loading: false,
  error: null,
  errorPath: null,
}));
vi.mock("@/lib/api", () => ({ useResource: () => resource }));
const definition = getDashboardWidget("analytics.active")!;
function properties() {
  const placement = createDashboardInstance(definition, "analytics-active");
  placement.config = {
    period: "custom",
    startDate: "2026-03-29",
    endDate: "2026-03-30",
    filterMode: "own",
    refreshSeconds: 30,
  };
  const section = {
    id: "main",
    title: "",
    collapsible: false,
    widgets: [placement],
  };
  return renderToStaticMarkup(
    <DashboardProperties
      definition={definition}
      placement={placement}
      section={section}
      sections={[section]}
      moveTargets={[section]}
      positionEnabled
      sizeEnabled
      configEnabled
      selectionEnabled
      full
      duplicateEnabled
      locale="de"
      text={dashboardDesignerText("de")}
      onChange={() => {}}
      onMove={() => {}}
      onOffset={() => {}}
      onDuplicate={() => {}}
      onRemove={() => {}}
    />,
  );
}
describe("Analytics Studio controls", () => {
  it("renders scoped site choice, exact dates and seconds without raw configuration editing", () => {
    const html = properties();
    expect(html).toContain("Current site");
    expect(html).toContain("2026-03-29");
    expect(html).toContain("2026-03-30");
    expect(html).toContain("30 Sek.");
    expect(html).toContain('type="date"');
  });
  it("withholds sites from a prior project response", () => {
    resource.path = "/projects/previous/analytics/sites";
    try {
      expect(properties()).not.toContain("Current site");
    } finally {
      resource.path = "/projects/current/analytics/sites";
    }
  });
  it("offers custom global periods and both bound date fields", () => {
    const html = renderToStaticMarkup(
      <DashboardFilterOptions
        widgets={[definition]}
        filters={{
          period: "custom",
          startDate: "2026-01-01",
          endDate: "2026-01-31",
        }}
        text={dashboardDesignerText("en")}
        onChange={() => {}}
      />,
    );
    expect(html).toContain("Custom range");
    expect(html).toContain("Start date");
    expect(html).toContain("End date");
    expect(html).toContain("2026-01-31");
  });
});
