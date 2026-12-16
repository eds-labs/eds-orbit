import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConfigurationStatus, SiteForm } from "./admin";
import { analyticsPath, parseOrigins, validOrigins } from "./api";
import { analyticsText } from "./labels";
import { analyticsWeb } from "./manifest";

describe("analytics administration", () => {
  it("rejects unsafe/nonexact origins and matches the API's 20-origin limit", () => {
    expect(
      parseOrigins(
        " https://example.test\nhttps://example.test\n\nhttp://localhost:4427 ",
      ),
    ).toEqual(["https://example.test", "http://localhost:4427"]);
    expect(validOrigins(["https://example.test"])).toBe(true);
    for (const origin of [
      "https://example.test/",
      "https://example.test/path",
      "https://user:pass@example.test",
      "file:///private",
      "https://example.test?token=x",
    ])
      expect(validOrigins([origin])).toBe(false);
    expect(
      validOrigins(
        Array.from({ length: 21 }, (_, index) => `https://${index}.test`),
      ),
    ).toBe(false);
    expect(validOrigins([])).toBe(false);
  });
  it("creates disabled sites with consent required and explicit saves in both languages", () => {
    for (const locale of ["en", "de"] as const) {
      const t = analyticsText(locale);
      const html = renderToStaticMarkup(
        <SiteForm
          projectId="project"
          timezone="Europe/Berlin"
          locale={locale}
          onCancel={() => {}}
          onSaved={() => {}}
        />,
      );
      expect(html).toContain(t.consent);
      expect(html).toContain('type="checkbox" checked=""');
      expect(html).toContain('value="90"');
      expect(html).toContain(t.enabled);
      expect(html).toContain(t.save);
      expect(html).not.toContain("localStorage");
    }
  });
  it("warns about stale configuration without claiming that capture expires or pending disable is effective", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    const sync = {
      state: "pending" as const,
      validUntil: "2026-12-16T11:00:00Z",
      lastSyncedAt: "2026-12-16T10:45:00Z",
      error: null,
    };
    for (const locale of ["de", "en"] as const) {
      const t = analyticsText(locale);
      const html = renderToStaticMarkup(
        <ConfigurationStatus
          site={{ enabled: false, sync }}
          locale={locale}
          now={now}
        />,
      );
      expect(html).toContain(t.requestedDisabled);
      expect(html).not.toContain(t.disabled);
      expect(html).toContain(t.stale);
      expect(html).toContain(t.staleHint);
      const fresh = renderToStaticMarkup(
        <ConfigurationStatus
          site={{
            enabled: true,
            sync: {
              ...sync,
              state: "synced",
              validUntil: "2026-12-16T13:00:00Z",
            },
          }}
          locale={locale}
          now={now}
        />,
      );
      expect(fresh).toContain(t.active);
      expect(fresh).not.toContain(t.stale);
    }
  });
  it("keeps native route keys separate from existing marketing analytics", () => {
    expect(analyticsWeb.views.filter(view => ["analytics-sites", "analytics-tracking", "analytics-privacy"].includes(view.key)).map((view) => view.key)).toEqual([
      "analytics-sites",
      "analytics-tracking",
      "analytics-privacy",
    ]);
    expect(analyticsWeb.views.filter(view => ["analytics-sites", "analytics-tracking", "analytics-privacy"].includes(view.key)).map((view) => view.path)).toEqual([
      "sites",
      "tracking",
      "privacy",
    ]);
    expect(analyticsPath("project/id", "/sites")).toBe(
      "/projects/project%2Fid/analytics/sites",
    );
  });
});
