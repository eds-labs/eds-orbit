import { describe, it, expect, vi } from "vitest";
import { createMatomoClient } from "./matomo.ts";
describe("Matomo page report transport", () => {
  it("requests flat URL rows through the bounded authenticated POST", async () => {
    const fetch = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get("flat")).toBe("1");
      expect(body.get("filter_limit")).toBe("1000");
      expect(body.get("format_metrics")).toBe("0");
      expect(String(_url)).not.toContain("token_auth");
      return new Response(
        JSON.stringify([{ label: "https://example.invalid/page", nb_hits: 2 }]),
        { headers: { "content-type": "application/json" } },
      );
    });
    const result = await createMatomoClient({
      baseUrl: "https://analytics.example.invalid",
      token: "synthetic-matomo-test-token",
      allowedSiteIds: [17],
      fetch,
    }).report({
      siteId: 17,
      method: "Actions.getPageUrls",
      period: "day",
      date: "2026-09-16",
      siteTimezone: "Europe/Berlin",
    });
    expect(result.complete).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it("imports search engines without nested keywords and preserves the organic segment", async () => {
  const fetch = vi.fn(async (_url: string | URL, init?: RequestInit) => {
    const body = new URLSearchParams(String(init?.body));
    expect(body.get("method")).toBe("Referrers.getSearchEngines");
    expect(body.get("segment")).toBe("referrerType==search");
    expect(body.get("expanded")).toBeNull();
    expect(body.get("idSubtable")).toBeNull();
    return Response.json([{ label: "Google", nb_visits: 4 }]);
  });
  const client = createMatomoClient({
    baseUrl: "https://analytics.example.invalid",
    token: "synthetic-matomo-test-token",
    allowedSiteIds: [17],
    fetch,
  });
  await expect(
    client.report({
      siteId: 17,
      period: "day",
      date: "2026-11-29",
      siteTimezone: "Europe/Berlin",
      method: "Referrers.getSearchEngines",
      segment: "organic_search",
    }),
  ).resolves.toMatchObject({
    segment: "organic_search",
    data: [{ label: "Google", nb_visits: 4 }],
  });
});

it("classifies Matomo error envelopes without exposing provider text", async () => {
  const fetch = vi.fn();
  const client = createMatomoClient({
    baseUrl: "https://analytics.example.invalid",
    token: "synthetic-matomo-test-token",
    allowedSiteIds: [17],
    fetch,
  });
  for (const [message, code] of [
    [
      "The token_auth is not valid; secret fixture",
      "MATOMO_AUTHENTICATION_FAILED",
    ],
    [
      "You can't access this resource as it requires 'view' access",
      "MATOMO_PERMISSION_DENIED",
    ],
    ["unknown API method; configuration details", "REPORT_UNAVAILABLE"],
  ]) {
    fetch.mockResolvedValueOnce(Response.json({ result: "error", message }));
    await expect(
      client.report({
        siteId: 17,
        period: "day",
        date: "2026-11-29",
        siteTimezone: "Europe/Berlin",
        method: "VisitsSummary.get",
      }),
    ).rejects.toMatchObject({ code, message: code });
  }
});
