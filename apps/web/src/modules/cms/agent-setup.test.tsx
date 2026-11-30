import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  useResource: (path: string) => ({
    loading: false,
    error: null,
    refresh() {},
    data: path.endsWith("/sites")
      ? {
          items: [
            {
              id: "site-a",
              name: "Independent workshop",
              baseUrl: "https://workshop.example.invalid",
              locales: ["fr", "es"],
              defaultLocale: "fr",
              archived: false,
            },
          ],
        }
      : { tools: [] },
  }),
}));
vi.mock("@/components/workspace-context", () => ({
  useWorkspace: () => ({ project: { id: "project-a" } }),
}));
import { renderToStaticMarkup } from "react-dom/server";
import { defaultConfig } from "@/platform/agents/logic";
import {
  EditorialSiteStep,
  EditorialBriefStep,
  EditorialOptionsStep,
  editorialOf,
  editorialProblems,
  withEditorial,
  withSeo,
  cmsAgentSetups,
  BLOG_SEO_AGENT,
} from "./agent-setup";

describe("project-specific Blog & SEO setup", () => {
  const initial = () =>
    withEditorial(defaultConfig(), {
      siteId: "site-a",
      locales: ["fr", "es"],
      audience: "Workshop owners",
      topics: ["Maintenance"],
      voice: "Practical",
      minWords: 800,
      maxWords: 1500,
    });
  it("renders only the connected site's languages and no fixed product names", () => {
    const html = renderToStaticMarkup(
      <EditorialSiteStep config={initial()} locale="en" onChange={() => {}} />,
    );
    expect(html).toContain("Independent workshop");
    expect(html).toContain("fr");
    expect(html).toContain("es");
    expect(html).not.toMatch(/FamilyPlan|uLiquid/);
    expect(html).toContain("Source language".toLowerCase());
  });
  it("reports missing setup and invalid word limits before submission", () => {
    expect(editorialProblems(defaultConfig(), "de")).toHaveLength(2);
    expect(editorialProblems(initial(), "en")).toEqual([]);
    expect(
      editorialProblems(
        withEditorial(initial(), { minWords: 1600, maxWords: 900 }),
        "en",
      ),
    ).toHaveLength(1);
    expect(
      cmsAgentSetups[BLOG_SEO_AGENT]!.prepare!(
        withEditorial(initial(), { topics: [" First ", "", "Second "] }),
      ).parameters?.topics,
    ).toEqual(["First", "Second"]);
  });
  it("toggles SEO without losing per-project settings or granting publication tools", () => {
    const on = withSeo(initial(), true);
    expect(on.modules).toContain("seo");
    expect(on.tools).toContain("seo_content_performance");
    expect(on.tools).not.toContain("social_schedule");
    expect(withSeo(withSeo(on, true), false).modules).not.toContain("seo");
    expect(editorialOf(withSeo(on, false))).toEqual(editorialOf(initial()));
  });
  it("makes optional image/social scope and human approval explicit in both languages", () => {
    for (const locale of ["de", "en"] as const) {
      const html = renderToStaticMarkup(
        <EditorialOptionsStep
          config={initial()}
          locale={locale}
          onChange={() => {}}
        />,
      );
      expect(html).toContain(
        locale === "de" ? "menschliche Freigabe" : "human approval",
      );
      expect(html).toContain(locale === "de" ? "Bildbriefing" : "Image brief");
      expect(html).toContain(locale === "de" ? "im Ergebnis" : "in the result");
      expect(html).toContain("disabled");
      const brief = renderToStaticMarkup(
        <EditorialBriefStep
          config={initial()}
          locale={locale}
          disabled
          onChange={() => {}}
        />,
      );
      expect(brief).toContain("Workshop owners");
      expect(brief).toContain("disabled");
    }
  });
});
