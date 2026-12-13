import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BacklinkProviderInput,
  backlinkRequest,
  backlinkResult,
} from "../advanced-backlink-contract.ts";
import {
  DATAFORSEO_BACKLINK_PRICING_VERSION,
  estimateDataForSeoBacklinks,
  executeDataForSeoBacklinks,
} from "./advanced-backlink-dataforseo.ts";

const credentials = {
  login: "synthetic-project",
  password: "synthetic-secret",
};
const taskId = "e55872ee-b33f-4e15-8391-a99efcc47865";
const base: BacklinkProviderInput = {
  mode: "links",
  domain: "example.org",
  target: "example.org",
  competitor: null,
  scope: "domain",
  state: "all",
  limit: 25,
  period: null,
};
const sample = {
  domain_from: "news.example.net",
  url_from: "https://news.example.net/guide?tracking=private#hidden",
  url_to: "https://www.example.org/landing?token=private",
  anchor: "Useful\u0000 guide",
  attributes: ["sponsored", "ugc", "nofollow", "nofollow"],
  dofollow: false,
  is_lost: true,
  is_new: false,
  is_broken: false,
  backlink_spam_score: 9,
  rank: 837,
  domain_from_rank: 500,
  first_seen: "2025-03-01 10:12:34 +00:00",
  last_seen: "2025-04-04 10:12:34 +00:00",
  page_from_ip: "192.168.10.11",
  url_to_status_code: 200,
  image_url: "https://news.example.net/asset",
};

function mockResponse(payload: unknown, cost = 0.024036) {
  const mock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      status_code: 20000,
      cost,
      tasks: [{ status_code: 20000, id: taskId, result: [payload] }],
    }),
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

function outbound(mock: ReturnType<typeof mockResponse>) {
  const [url, options] = mock.mock.calls[0]!;
  return {
    url,
    method: options?.method,
    payload: JSON.parse(String(options?.body))[0],
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("DataForSEO AP04 backlinks", () => {
  it("quotes the vendor task and bounded result rows without transmitting", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(DATAFORSEO_BACKLINK_PRICING_VERSION).toBe(
      "backlinks-live-2026-12-13",
    );
    expect(estimateDataForSeoBacklinks(base)).toBe(24_900);
    expect(estimateDataForSeoBacklinks({ ...base, limit: 100 })).toBe(27_600);
    expect(
      estimateDataForSeoBacklinks({
        ...base,
        mode: "history",
        period: { from: "2025-04-01", to: "2025-04-30" },
      }),
    ).toBe(25_080);
    expect(() =>
      estimateDataForSeoBacklinks({ ...base, limit: 101 }),
    ).toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(backlinkRequest.safeParse({ mode: "gap" }).success).toBe(false);
    expect(
      backlinkRequest.safeParse({
        mode: "history",
        page: "https://example.org/",
      }).success,
    ).toBe(false);
  });

  it("normalizes links safely and preserves the actual receipt independently", async () => {
    const mock = mockResponse(
      {
        target: "example.org",
        total_count: 7,
        items_count: 4,
        items: [
          sample,
          { ...sample, url_from: "https://10.0.0.1/admin" },
          { ...sample, url_to: "https://other.example.net/elsewhere" },
          {
            ...sample,
            url_to: "https://example.org/broken",
            url_to_status_code: 404,
            is_lost: false,
            is_broken: true,
          },
        ],
      },
      0.024144,
    );
    const { data, receipt } = await executeDataForSeoBacklinks(
      base,
      credentials,
      "local-research-id",
    );
    expect(outbound(mock)).toMatchObject({
      url: "https://api.dataforseo.com/v3/backlinks/backlinks/live",
      method: "POST",
      payload: {
        target: "example.org",
        rank_scale: "one_thousand",
        backlinks_status_type: "all",
        exclude_internal_backlinks: true,
        include_subdomains: false,
        limit: 25,
      },
    });
    expect(data).toMatchObject({
      kind: "backlinks",
      source: "dataforseo",
      returnedCount: 2,
      droppedCount: 2,
      totalCount: 7,
      coverage: "bounded",
      links: [
        {
          anchor: "Useful  guide",
          sourceUrl: "https://news.example.net/guide",
          targetUrl: "https://www.example.org/landing",
          attributes: ["sponsored", "ugc", "nofollow"],
          isLost: true,
          doFollow: false,
          firstSeen: "2025-03-01T10:12:34.000Z",
          rank: 837,
          sourceDomainRank: 500,
          spamScore: 9,
        },
        { targetStatus: 404 },
      ],
      opportunities: [
        { kind: "review_target", priority: "high" },
        { kind: "reclaim", priority: "medium" },
      ],
    });
    expect(JSON.stringify(data)).not.toContain("private");
    expect(JSON.stringify(data)).not.toContain("192.168");
    expect(JSON.stringify(data)).not.toContain(taskId);
    expect(receipt).toMatchObject({
      providerTaskId: taskId,
      actualCostMicros: 24_144,
    });
    expect(backlinkResult.safeParse(data).success).toBe(true);
    expect(
      backlinkResult.safeParse({
        ...data,
        links: [{ ...data.links[0], sourceUrl: "javascript:alert(1)" }],
      }).success,
    ).toBe(false);
  });

  it("uses the provider's new/lost filtering and applies exact landing-page bounds", async () => {
    const target = "https://www.example.org/landing";
    const mock = mockResponse({
      target,
      items_count: 2,
      total_count: 2,
      items: [
        { ...sample, is_new: true, is_lost: false },
        {
          ...sample,
          url_to: "https://www.example.org/landing/child",
          is_new: true,
          is_lost: false,
        },
      ],
    });
    const filtered = await executeDataForSeoBacklinks(
      { ...base, target, scope: "page", state: "new" },
      credentials,
      "new",
    );
    expect(outbound(mock).payload).toMatchObject({
      target,
      backlinks_status_type: "live",
      filters: ["is_new", "=", true],
    });
    expect(filtered.data).toMatchObject({
      scope: "page",
      state: "new",
      returnedCount: 1,
      droppedCount: 1,
    });
    const second = mockResponse({ target, items: [sample], total_count: 1 });
    await executeDataForSeoBacklinks(
      { ...base, target, scope: "page", state: "lost" },
      credentials,
      "lost",
    );
    expect(outbound(second).payload).toMatchObject({
      backlinks_status_type: "lost",
    });
    expect(outbound(second).payload).not.toHaveProperty("filters");
  });

  it("keeps referring domain, history and gap observations traceable to their endpoint", async () => {
    const domain = {
      domain: "publisher.example.net",
      rank: 270,
      backlinks: 3,
      backlinks_spam_score: 33,
    };
    const domains = mockResponse({
      target: base.target,
      total_count: 1,
      items: [domain],
    });
    const first = await executeDataForSeoBacklinks(
      { ...base, mode: "domains" },
      credentials,
      "domains",
    );
    expect(outbound(domains).url).toBe(
      "https://api.dataforseo.com/v3/backlinks/referring_domains/live",
    );
    expect(first.data).toMatchObject({
      domains: [
        { domain: domain.domain, rank: 270, backlinks: 3, spamScore: 33 },
      ],
    });
    const history = mockResponse({
      target: base.target,
      date_from: "2025-05-01",
      date_to: "2025-05-30",
      items_count: 2,
      items: [
        {
          date: "2025-05-30",
          backlinks: 16,
          referring_domains: 3,
          new_backlinks: 5,
          lost_backlinks: 2,
        },
        {
          date: "2025-05-01",
          backlinks: 13,
          new_backlinks: 2,
          lost_backlinks: 1,
        },
      ],
    });
    const second = await executeDataForSeoBacklinks(
      {
        ...base,
        mode: "history",
        period: { from: "2025-05-01", to: "2025-05-30" },
      },
      credentials,
      "history",
    );
    expect(outbound(history)).toMatchObject({
      url: "https://api.dataforseo.com/v3/backlinks/history/live",
      payload: {
        target: base.target,
        date_from: "2025-05-01",
        date_to: "2025-05-30",
      },
    });
    expect(second.data.history).toMatchObject([
      { date: "2025-05-01", backlinks: 13, newBacklinks: 2, lostBacklinks: 1 },
      {
        date: "2025-05-30",
        backlinks: 16,
        referringDomains: 3,
        newBacklinks: 5,
        lostBacklinks: 2,
      },
    ]);
    const competitor = "competitor.example.org";
    const gap = mockResponse({
      targets: { "1": competitor },
      total_count: 4,
      items: [
        {
          domain_intersection: {
            "1": { ...domain, domain: undefined, target: domain.domain },
          },
        },
      ],
    });
    const third = await executeDataForSeoBacklinks(
      { ...base, mode: "gap", competitor, target: competitor },
      credentials,
      "gap",
    );
    expect(outbound(gap)).toMatchObject({
      url: "https://api.dataforseo.com/v3/backlinks/domain_intersection/live",
      payload: {
        targets: { "1": competitor },
        exclude_targets: ["example.org"],
      },
    });
    expect(third.data).toMatchObject({
      competitor,
      opportunities: [
        {
          kind: "partner",
          evidence: "provider_competitor_gap",
          domain: domain.domain,
        },
      ],
    });
  });

  it("rejects mismatched echoes and excess rows with the confirmed cost intact", async () => {
    mockResponse({ target: "other.example.net", items: [] });
    await expect(
      executeDataForSeoBacklinks(base, credentials, "invalid"),
    ).rejects.toMatchObject({
      code: "SEO_PROVIDER_INVALID_RESPONSE",
      actualCostMicros: 24_036,
      providerTaskId: taskId,
    });
    mockResponse({ target: base.target, items: [sample, sample] }, 0.024072);
    await expect(
      executeDataForSeoBacklinks(
        { ...base, limit: 1 },
        credentials,
        "invalid-limit",
      ),
    ).rejects.toMatchObject({
      code: "SEO_PROVIDER_INVALID_RESPONSE",
      actualCostMicros: 24_072,
    });
  });

  it("preserves confirmed empty totals as no data", async () => {
    mockResponse(
      { target: base.target, total_count: 0, items_count: 0, items: null },
      0.024,
    );
    const result = await executeDataForSeoBacklinks(base, credentials, "empty");
    expect(result.data).toMatchObject({
      totalCount: 0,
      coverage: "no_data",
      returnedCount: 0,
      links: [],
    });
    expect(result.receipt.actualCostMicros).toBe(24_000);
  });
});
