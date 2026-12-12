import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  createDashboardInstance,
  getDashboardWidget,
  standardDashboardLayout,
  validateDashboardLayout,
  type DashboardLayout,
  type DashboardPersonalPolicy,
} from "../../../../../packages/studio/src/dashboard";
import { DashboardDesigner } from "./dashboard-designer";
import {
  editDashboardSection,
  moveDashboardSection,
  moveDashboardWidget,
  removeDashboardSection,
} from "./dashboard-designer-model";

const activity = getDashboardWidget("marketing.matomo")!;
const marketing = getDashboardWidget("marketing.overview")!;
const restricted: DashboardPersonalPolicy = {
  widgetPosition: false,
  widgetSize: false,
  widgetSelection: false,
  widgetConfig: false,
  dashboardSections: false,
  globalPlacement: false,
};

function sampleLayout(): DashboardLayout {
  return {
    ...standardDashboardLayout("marketing.overview"),
    sections: [
      {
        id: "visibility",
        title: "Website",
        collapsible: false,
        widgets: [
          createDashboardInstance(activity, "visits"),
          createDashboardInstance(marketing, "summary"),
        ],
      },
      {
        id: "campaigns",
        title: "Campaigns",
        collapsible: true,
        widgets: [createDashboardInstance(activity, "views")],
      },
      { id: "empty", title: "Empty section", collapsible: false, widgets: [] },
    ],
  };
}

function widgetOrder(layout: DashboardLayout) {
  return layout.sections.map(({ widgets }) => widgets.map(({ id }) => id));
}

describe("dashboard designer operations", () => {
  it("reorders instances independently of their widget definition", () => {
    const source = sampleLayout();
    const moved = moveDashboardWidget(source, "visits", "visibility", 1);

    expect(widgetOrder(moved)).toEqual([["summary", "visits"], ["views"], []]);
    expect(widgetOrder(source)).toEqual([["visits", "summary"], ["views"], []]);
    expect(validateDashboardLayout("marketing.overview", moved).ok).toBe(true);
  });

  it("moves an instance into an empty section and keeps its configuration", () => {
    const source = editDashboardSection(
      sampleLayout(),
      "campaigns",
      (entry) => ({
        ...entry,
        widgets: [
          {
            ...entry.widgets[0],
            width: 9,
            height: "tall",
            config: { filterMode: "own", period: "28d", metric: "pageviews" },
          },
        ],
      }),
    );
    const moved = moveDashboardWidget(source, "views", "empty", 0);

    expect(widgetOrder(moved)).toEqual([["visits", "summary"], [], ["views"]]);
    expect(moved.sections[2].widgets[0]).toEqual(source.sections[1].widgets[0]);
    expect(validateDashboardLayout("marketing.overview", moved).ok).toBe(true);
  });

  it("keeps reading order when folding a section into a neighbor", () => {
    const source = sampleLayout();
    const reordered = moveDashboardSection(source, "campaigns", -1);
    const removed = removeDashboardSection(reordered, "campaigns");

    expect(reordered.sections.map(({ id }) => id)).toEqual([
      "campaigns",
      "visibility",
      "empty",
    ]);
    expect(widgetOrder(removed)).toEqual([["views", "visits", "summary"], []]);
    expect(validateDashboardLayout("marketing.overview", removed).ok).toBe(
      true,
    );
  });
});

describe("dashboard designer rendering", () => {
  it("shows a labelled synthetic canvas, responsive controls and registered filters", () => {
    const onChange = vi.fn();
    const output = renderToStaticMarkup(
      <DashboardDesigner
        layout={sampleLayout()}
        widgets={[activity, marketing]}
        locale="en"
        onChange={onChange}
      />,
    );

    expect(output).toContain("Widget library");
    expect(output).toContain("Example data");
    expect(output).toContain(">Tablet<");
    expect(output).toContain(">Phone<");
    expect(output).toContain("Dashboard filters");
    expect(output).toContain("Last 28 days");
    expect(output).toContain('aria-label="Move widget · Website activity"');
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses the supplied authorization projection and keeps unavailable placements without their details", () => {
    const layout = sampleLayout();
    layout.sections[0].widgets[0].config.title =
      "Restricted saved widget title";
    const output = renderToStaticMarkup(
      <DashboardDesigner
        layout={layout}
        widgets={[marketing]}
        locale="en"
        onChange={vi.fn()}
      />,
    );

    expect(output).toContain('data-instance-id="visits"');
    expect(output).toContain("Unavailable");
    expect(output).not.toContain("Restricted saved widget title");
    expect(output).not.toContain("Website activity");
    expect(output).not.toContain("Dashboard filters");
  });

  it("does not render move and grouping controls in restricted personal mode", () => {
    const output = renderToStaticMarkup(
      <DashboardDesigner
        layout={sampleLayout()}
        widgets={[activity, marketing]}
        locale="en"
        onChange={vi.fn()}
        personal
        policy={restricted}
      />,
    );

    expect(output).toContain("Personal dashboard");
    expect(output).toContain(
      "Your layout profile limits the available changes.",
    );
    expect(output).not.toContain("Move widget");
    expect(output).not.toContain("Add section");
    expect(output).not.toContain(">Tablet<");
  });
});
