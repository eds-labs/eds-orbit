import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { webRegistry } from "@/modules/registry";
import type { NavGroup } from "./nav-groups";
import { projectHref, routeTable, type Route } from "./routes";
import { SidebarNav, type SidebarNavProps } from "./sidebar-nav";
const table = routeTable(webRegistry);
const route = (key: string) => table.routes.find((r) => r.key === key)!;
const groups: NavGroup[] = [
  { id: "top", label: null, entries: [route("home"), route("chat")] },
  {
    id: "marketing",
    label: { en: "Marketing", de: "Marketing" },
    entries: [route("missions"), route("approvals")],
  },
  {
    id: "support-service",
    label: { en: "Support & service", de: "Support & Service" },
    entries: [route("support"), route("support-tickets")],
  },
];
const hrefOf = (r: Route) => projectHref("p1", r);
const href = (key: string) => `href="${hrefOf(route(key))}"`;
const props: SidebarNavProps = {
  groups,
  activeKey: "missions",
  activeGroupId: "marketing",
  hrefOf,
  locale: "en",
  scope: { userId: "u1", workspaceId: "o1", projectId: "p1" },
  navigationKey: "/p/p1/marketing/missions",
};
const render = (options: Partial<SidebarNavProps> = {}) =>
  renderToStaticMarkup(<SidebarNav {...props} {...options} />);
const head = (html: string, id: string) =>
  new RegExp(
    `<button[^>]*aria-controls="workspace-nav-group-${id}"[^>]*>.*?</button>`,
  ).exec(html)?.[0];
describe("business sidebar semantics", () => {
  it("starts only the current area open, with direct top links and no module headings", () => {
    const html = render();
    expect(head(html, "marketing")).toContain('aria-expanded="true"');
    expect(head(html, "support-service")).toContain('aria-expanded="false"');
    expect(head(html, "top")).toBeUndefined();
    for (const key of ["home", "chat", "missions", "approvals"])
      expect(html).toContain(href(key));
    expect(html).not.toContain(href("support-tickets"));
    expect(html).not.toContain("nav-section-label");
    expect(html).not.toContain("nav-settings-link");
  });
  it("keeps controlled elements present and only two levels", () => {
    const html = render();
    expect(html).toContain(
      'id="workspace-nav-group-support-service" class="nav-group-list" hidden=""',
    );
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.match(/<ul/g)).toHaveLength(2);
    expect(html).not.toMatch(/<li[^>]*><button/);
  });
  it("marks real destinations current and uses localized group labels", () => {
    const html = render({
      locale: "de",
      activeGroupId: "support-service",
      activeKey: "support-tickets",
    });
    expect(html).toContain('aria-label="Arbeitsbereich"');
    expect(head(html, "support-service")).toContain("Support &amp; Service");
    expect(
      new RegExp(`<a[^>]*${href("support-tickets")}[^>]*>`).exec(html)?.[0],
    ).toContain('aria-current="page"');
  });
  it("never sums different destination badges in a collapsed heading", () => {
    const html = render({
      activeGroupId: "support-service",
      badges: { approvals: 3, missions: 2 },
      urgent: new Set(["approvals"]),
    });
    expect(head(html, "marketing")).not.toContain("nav-badge");
    const single = render({
      activeGroupId: "support-service",
      badges: { approvals: 3 },
      urgent: new Set(["approvals"]),
    });
    expect(head(single, "marketing")).toContain(">3<");
    expect(head(single, "marketing")).toContain("to do, urgent");
    const open = render({ badges: { approvals: 3 } });
    expect(head(open, "marketing")).not.toContain("nav-badge");
    expect(
      new RegExp(`<a[^>]*${href("approvals")}.*?</a>`).exec(open)?.[0],
    ).toContain(">3<");
  });
  it("shows unknown inventory counts as unknown, never as zero or added attention", () => {
    const base = route("missions");
    const counted: Route = {
      ...base,
      nav: {
        ...base.nav!,
        count: {
          path: () => "/synthetic",
          label: (n, complete) =>
            complete ? `${n} records` : "Record count incomplete",
        },
      },
    };
    const html = render({
      groups: [
        { id: "marketing", label: groups[1]!.label, entries: [counted] },
      ],
      navCounts: { missions: { total: 0, complete: false, counts: {} } },
    });
    expect(html).toContain('aria-hidden="true">?</span>');
    expect(html).toContain("Record count incomplete");
    expect(html).not.toContain(">0<");
    expect(head(html, "marketing")).not.toContain("nav-badge");
  });
  it("omits empty areas and does not synthesize arbitrary settings links", () => {
    const html = render({
      groups: [...groups, { id: "gone", label: null, entries: [] }].map(
        (g) => ({ ...g, settingsHref: "/ambiguous-settings" }),
      ),
    });
    expect(head(html, "gone")).toBeUndefined();
    expect(html).not.toContain("/ambiguous-settings");
  });
});
