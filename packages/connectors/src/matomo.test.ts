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

it("marks only a valid unsegmented singleton daily summary complete without claiming period closure", async () => {
  const fetch = vi.fn();
  const client = createMatomoClient({
    baseUrl: "https://analytics.example.invalid",
    token: "synthetic-token",
    allowedSiteIds: [17],
    fetch,
  });
  const input = {
    siteId: 17,
    method: "VisitsSummary.get" as const,
    period: "day" as const,
    date: "2026-12-01",
    siteTimezone: "UTC",
  };
  for (const [body, complete] of [
    [{ nb_visits: 3, nb_actions: 7, nb_uniq_visitors: 2 }, true],
    [{ nb_visits: "0", nb_actions: "0" }, true],
    [{ nb_visits: 3 }, false],
    [{ nb_visits: -1, nb_actions: 2 }, false],
    [{ nb_visits: 1, nb_actions: 2, nb_uniq_visitors: "invalid" }, false],
    [{ nb_visits: 1, nb_actions: 2, nested: { nb_visits: 1 } }, false],
    [[{ nb_visits: 1, nb_actions: 2 }], false],
    [{ "2026-12-01": { nb_visits: 1, nb_actions: 2 } }, false],
  ] as const) {
    fetch.mockResolvedValueOnce(Response.json(body));
    expect((await client.report(input)).complete).toBe(complete);
  }
  fetch.mockImplementation(async () =>
    Response.json({ nb_visits: 3, nb_actions: 7 }),
  );
  expect(
    (await client.report({ ...input, segment: "organic_search" })).complete,
  ).toBe(false);
  expect((await client.report({ ...input, period: "month" })).complete).toBe(
    false,
  );
  expect(
    (await client.report({ ...input, method: "Goals.get" })).complete,
  ).toBe(false);
  expect((await client.report({ ...input, date: "2099-12-01" })).complete).toBe(
    false,
  );
});

it("uses the source timezone to distinguish an open day from a closed day", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-29T22:30:00Z"));
  try {
    const fetch = vi.fn(async () =>
      Response.json({ nb_visits: 1, nb_actions: 2 }),
    );
    const client = createMatomoClient({
      baseUrl: "https://analytics.example.invalid",
      token: "synthetic-token",
      allowedSiteIds: [17],
      fetch,
    });
    const input = {
      siteId: 17,
      method: "VisitsSummary.get" as const,
      period: "day" as const,
      date: "2026-03-29",
      siteTimezone: "Europe/Berlin",
    };
    expect((await client.report(input)).complete).toBe(true);
    expect(
      (await client.report({ ...input, siteTimezone: "America/New_York" }))
        .complete,
    ).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
