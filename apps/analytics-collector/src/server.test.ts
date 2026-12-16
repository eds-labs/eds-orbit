import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCollector, type CollectorStore } from "./server.ts";
import { collectorConfig } from "./config.ts";

const now = new Date("2026-12-16T12:00:00Z");
const site = {
  id: "00000000-0000-4000-8000-000000000001",
  workspaceId: "00000000-0000-4000-8000-000000000002",
  projectId: "00000000-0000-4000-8000-000000000003",
  trackingId: "a_public_tracking_id_1234",
  allowedOrigins: ["https://example.test"],
  consentRequired: true,
  enabled: true,
  retentionDays: 30,
  configVersion: 1,
  validUntil: new Date("2026-12-17T00:00:00Z"),
};
const event = {
  id: "00000000-0000-4000-8000-000000000004",
  type: "pageview",
  timestamp: now.toISOString(),
  url: "https://example.test/page?token=secret#private",
};
const batch = { trackingId: site.trackingId, consent: true, events: [event] };
const headers = {
  origin: "https://example.test",
  "content-type": "application/json",
};
const apps: Awaited<ReturnType<typeof buildCollector>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
async function fixture(
  options: Partial<Parameters<typeof buildCollector>[0]> = {},
) {
  const store: CollectorStore = {
    lookupSite: vi.fn(async () => site),
    enqueue: vi.fn(async () => ({ accepted: 1, duplicates: 0 })),
    health: vi.fn(async () => true),
  };
  const app = await buildCollector({ store, now: () => now, ...options });
  apps.push(app);
  return { app, store };
}
describe("independent analytics collector", () => {
  it("acknowledges sanitized durable input without Core and keeps tenant identity out of events", async () => {
    const { app, store } = await fixture();
    const response = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers,
      payload: {
        ...batch,
        events: [
          { ...event, referrer: "https://search.test/q?email=private#token" },
        ],
      },
    });
    expect(response.statusCode).toBe(202);
    expect(store.enqueue).toHaveBeenCalledWith(site, [
      {
        id: event.id,
        type: "pageview",
        occurredAt: event.timestamp,
        url: "https://example.test/page",
        referrer: "https://search.test/q",
      },
    ]);
    expect(response.headers["access-control-allow-origin"]).toBe(
      headers.origin,
    );
  });
  it.each([
    ["missing origin", { ...headers, origin: "" }, batch, 403],
    [
      "forged suffix origin",
      { ...headers, origin: "https://example.test.evil.test" },
      batch,
      403,
    ],
    [
      "cross-site URL",
      headers,
      { ...batch, events: [{ ...event, url: "https://evil.test/page" }] },
      403,
    ],
    [
      "tenant injection",
      headers,
      { ...batch, workspaceId: site.workspaceId },
      400,
    ],
    [
      "arbitrary properties",
      headers,
      { ...batch, events: [{ ...event, properties: { email: "secret" } }] },
      400,
    ],
    ["consent denied", headers, { ...batch, consent: false }, 403],
    [
      "future event",
      headers,
      { ...batch, events: [{ ...event, timestamp: "2027-01-01T00:00:00Z" }] },
      400,
    ],
    [
      "old event",
      headers,
      { ...batch, events: [{ ...event, timestamp: "2026-12-01T00:00:00Z" }] },
      400,
    ],
    ["empty batch", headers, { ...batch, events: [] }, 400],
    [
      "oversized batch",
      headers,
      { ...batch, events: Array.from({ length: 51 }, () => event) },
      400,
    ],
    ["bot", { ...headers, "user-agent": "ExampleBot" }, batch, 403],
    [
      "non-http referrer",
      headers,
      { ...batch, events: [{ ...event, referrer: "file:///private/file" }] },
      400,
    ],
  ])(
    "rejects %s before persistence",
    async (_label, inputHeaders, payload, expected) => {
      const { app, store } = await fixture();
      const response = await app.inject({
        method: "POST",
        url: "/v1/events",
        headers: inputHeaders,
        payload,
      });
      expect(response.statusCode).toBe(expected);
      if (inputHeaders.origin)
        expect(response.headers["access-control-allow-origin"]).toBe(
          inputHeaders.origin,
        );
      expect(store.enqueue).not.toHaveBeenCalled();
    },
  );
  it("normalizes offset timestamps and passes bounded explicit campaign labels", async () => {
    const { app, store } = await fixture();
    const campaign = {
      source: "newsletter",
      medium: "email",
      name: "winter-2026",
    };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: {
            ...batch,
            events: [
              { ...event, timestamp: "2026-12-16T13:00:00+01:00", campaign },
            ],
          },
        })
      ).statusCode,
    ).toBe(202);
    expect(vi.mocked(store.enqueue).mock.calls[0]?.[1][0]).toMatchObject({
      occurredAt: now.toISOString(),
      campaign,
    });
  });
  it("fails closed on expired, disabled or unknown site configurations", async () => {
    for (const value of [
      null,
      { ...site, enabled: false },
      { ...site, validUntil: now },
    ]) {
      const { app, store } = await fixture();
      vi.mocked(store.lookupSite).mockResolvedValue(value);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/v1/events",
            headers,
            payload: batch,
          })
        ).statusCode,
      ).toBe(403);
      expect(store.enqueue).not.toHaveBeenCalled();
    }
  });
  it("returns retryable failure when durability fails and never exposes database errors", async () => {
    const { app, store } = await fixture();
    vi.mocked(store.enqueue).mockRejectedValue(new Error("password=private"));
    const response = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers,
      payload: batch,
    });
    expect(response.statusCode).toBe(503);
    expect(response.headers["retry-after"]).toBe("5");
    expect(response.body).not.toContain("private");
  });
  it("enforces bounded requests and per-process IP rate limits", async () => {
    const { app } = await fixture({ maxRequestsPerMinute: 1 });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: batch,
        })
      ).statusCode,
    ).toBe(202);
    const limited = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers,
      payload: batch,
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["access-control-allow-origin"]).toBe(headers.origin);
    const other = await fixture();
    expect(
      (
        await other.app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: JSON.stringify({ value: "x".repeat(70_000) }),
        })
      ).statusCode,
    ).toBe(413);
  });
  it("requires consent for identifiers even on cookieless-enabled sites", async () => {
    const { app, store } = await fixture();
    vi.mocked(store.lookupSite).mockResolvedValue({
      ...site,
      consentRequired: false,
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: { ...batch, consent: false },
        })
      ).statusCode,
    ).toBe(202);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: {
            ...batch,
            consent: false,
            events: [{ ...event, sessionId: event.id }],
          },
        })
      ).statusCode,
    ).toBe(403);
  });
  it("excludes configured internal addresses without persisting the address", async () => {
    const { app, store } = await fixture({
      excludedIps: new Set(["127.0.0.1"]),
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: batch,
        })
      ).statusCode,
    ).toBe(403);
    expect(store.enqueue).not.toHaveBeenCalled();
  });
  it("reports readiness and protects operational counters", async () => {
    const token = "x".repeat(32);
    const { app, store } = await fixture({ metricsToken: token });
    expect((await app.inject("/health/ready")).statusCode).toBe(200);
    vi.mocked(store.health).mockResolvedValue(false);
    expect((await app.inject("/health/ready")).statusCode).toBe(503);
    expect((await app.inject("/health/live")).statusCode).toBe(200);
    expect((await app.inject("/metrics")).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          url: "/metrics",
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(200);
  });
  it("validates config without revealing credential values", () => {
    expect(() =>
      collectorConfig({ ANALYTICS_DATABASE_URL: "secret-value" }),
    ).toThrow("ANALYTICS_COLLECTOR_CONFIG_INVALID");
  });
});
