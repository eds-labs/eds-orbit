import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCollector, type CollectorStore } from "./server.ts";
import { collectorConfig } from "./config.ts";
import { localGeographyLookup } from "./geoip.ts";
import { enrichAttribution } from "../../../packages/analytics-store/src/attribution-observation.ts";
import { AnalyticsBusinessConflict } from "../../../packages/analytics-store/src/business-observation.ts";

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
    expect(response.json()).toEqual({ status: "accepted", received: 1 });
    expect(store.enqueue).toHaveBeenCalledWith(site, [
      {
        id: event.id,
        type: "pageview",
        occurredAt: event.timestamp,
        url: "https://example.test/page",
        source: "browser",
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
  it("rejects explicitly disabled or unknown site configurations", async () => {
    for (const value of [null, { ...site, enabled: false }]) {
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
  it("continues capture with last confirmed configuration after its refresh deadline", async () => {
    const { app, store } = await fixture();
    vi.mocked(store.lookupSite).mockResolvedValue({
      ...site,
      validUntil: new Date(now.getTime() - 3600000),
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
    ).toBe(202);
    expect(store.enqueue).toHaveBeenCalled();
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
    expect(response.headers["access-control-expose-headers"]).toBe(
      "retry-after",
    );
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
  it("authenticates server tracking without browser origins and stamps trusted provenance", async () => {
    const { app, store } = await fixture();
    const auth = vi.fn(async () => site);
    store.authenticateServer = auth;
    const token = "s".repeat(43);
    const response = await app.inject({
      method: "POST",
      url: "/v1/server-events",
      headers: { authorization: `Bearer ${token}` },
      payload: batch,
    });
    expect(response.statusCode).toBe(202);
    expect(auth).toHaveBeenCalledWith(
      site.trackingId,
      expect.stringMatching(/^[a-f0-9]{64}$/),
    );
    expect(vi.mocked(store.enqueue).mock.calls[0][1][0]).toMatchObject({
      source: "server",
    });
    expect(JSON.stringify(vi.mocked(store.enqueue).mock.calls)).not.toContain(
      token,
    );
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/server-events",
          headers,
          payload: batch,
        })
      ).statusCode,
    ).toBe(401);
    auth.mockResolvedValue(null as never);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/server-events",
          headers: { authorization: `Bearer ${token}` },
          payload: batch,
        })
      ).statusCode,
    ).toBe(401);
  });
  it("does not trust client provenance and rejects server events for other domains", async () => {
    const { app, store } = await fixture();
    store.authenticateServer = async () => site;
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/events",
          headers,
          payload: { ...batch, events: [{ ...event, source: "server" }] },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/server-events",
          headers: { authorization: `Bearer ${"s".repeat(43)}` },
          payload: {
            ...batch,
            events: [{ ...event, url: "https://other.test/" }],
          },
        })
      ).statusCode,
    ).toBe(403);
    expect(store.enqueue).not.toHaveBeenCalled();
  });
  it("validates config without revealing credential values", () => {
    expect(() =>
      collectorConfig({ ANALYTICS_DATABASE_URL: "secret-value" }),
    ).toThrow("ANALYTICS_COLLECTOR_CONFIG_INVALID");
  });
});

describe("coarse server geography", () => {
  it("rejects browser geography, mismatched regions and nonconsented enrichment", async () => {
    const { app, store } = await fixture();
    const geography = { country: "DE", region: "DE-BW" };
    const browser = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers,
      payload: { ...batch, events: [{ ...event, geography }] },
    });
    expect(browser.statusCode).toBe(403);
    expect(store.enqueue).not.toHaveBeenCalled();
    const invalid = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers,
      payload: {
        ...batch,
        events: [{ ...event, geography: { country: "DE", region: "US-CA" } }],
      },
    });
    expect(invalid.statusCode).toBe(400);
    const serverStore = {
      ...store,
      authenticateServer: vi.fn(async () => ({
        ...site,
        consentRequired: false,
      })),
    };
    const server = await buildCollector({ store: serverStore, now: () => now });
    apps.push(server);
    const response = await server.inject({
      method: "POST",
      url: "/v1/server-events",
      headers: { authorization: `Bearer ${"s".repeat(43)}` },
      payload: { ...batch, consent: false, events: [{ ...event, geography }] },
    });
    expect(response.statusCode).toBe(403);
    expect(serverStore.enqueue).not.toHaveBeenCalled();
  });
  it("persists only authenticated consented coarse codes with server provenance", async () => {
    const store: CollectorStore = {
      lookupSite: async () => site,
      authenticateServer: async () => site,
      enqueue: vi.fn(async () => ({})),
      health: async () => true,
    };
    const { app } = await fixture({ store });
    const response = await app.inject({
      method: "POST",
      url: "/v1/server-events",
      headers: { authorization: `Bearer ${"s".repeat(43)}` },
      payload: {
        ...batch,
        events: [{ ...event, geography: { country: "DE", region: "DE-BW" } }],
      },
    });
    expect(response.statusCode).toBe(202);
    expect(store.enqueue).toHaveBeenCalledWith(site, [
      expect.objectContaining({
        source: "server",
        geography: { country: "DE", region: "DE-BW", source: "server" },
      }),
    ]);
  });
});

describe("authenticated conversion metadata", () => {
  it("requires server authentication, opaque keys, paired money and consent", async () => {
    const store: CollectorStore = {
      lookupSite: async () => site,
      authenticateServer: async () => site,
      enqueue: vi.fn(async () => ({ accepted: 1, duplicates: 0 })),
      health: async () => true,
    };
    const { app } = await fixture({ store });
    const conversion = {
      key: "00000000-0000-4000-8000-000000000009",
      amountMinor: 1234,
      currency: "EUR",
    };
    const input = { ...event, type: "event", name: "purchase", conversion };
    const browser = await app.inject({
      method: "POST",
      url: "/v1/events",
      headers,
      payload: { ...batch, events: [input] },
    });
    expect(browser.statusCode).toBe(403);
    expect(store.enqueue).not.toHaveBeenCalled();
    const send = (changes: Record<string, unknown> = {}, consent = true) =>
      app.inject({
        method: "POST",
        url: "/v1/server-events",
        headers: { ...headers, authorization: "Bearer " + "x".repeat(43) },
        payload: { ...batch, consent, events: [{ ...input, ...changes }] },
      });
    expect((await send()).statusCode).toBe(202);
    expect(store.enqueue).toHaveBeenLastCalledWith(site, [
      expect.objectContaining({ source: "server", conversion }),
    ]);
    expect((await send({ conversion: undefined })).statusCode).toBe(400);
    expect(
      (await send({ conversion: { key: "order-customer-private" } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send({ conversion: { ...conversion, customerId: "private" } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send({ conversion: { key: conversion.key, amountMinor: 1 } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send({ conversion: { ...conversion, amountMinor: -1 } }))
        .statusCode,
    ).toBe(400);
    expect((await send({}, false)).statusCode).toBe(403);
  });
});

describe("browser observation v2", () => {
  it("uses the authorized site and exact origin as identity namespaces and shows durable receipts", async () => {
    const { app, store } = await fixture();
    const originA = headers.origin;
    const originB = "https://app.example.test";
    const boundSite = { ...site, allowedOrigins: [originA, originB] };
    vi.mocked(store.lookupSite).mockResolvedValue(boundSite);
    const rawId = "00000000-0000-4000-8000-000000000033";
    const post = (origin: string) =>
      app.inject({
        method: "POST",
        url: "/v1/events",
        headers: { ...headers, origin },
        payload: {
          ...batch,
          events: [
            {
              ...event,
              url: origin + "/page",
              observationVersion: 2,
              sessionId: rawId,
              visitorId: rawId,
              sessionSequence: 1,
            },
          ],
        },
      });
    const first = await post(originA);
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({
      status: "accepted",
      received: 1,
      accepted: 1,
      duplicates: 0,
    });
    const normalized = vi.mocked(store.enqueue).mock.calls[0][1][0];
    expect(normalized).toMatchObject({
      observationVersion: 2,
      sessionSequence: 1,
      source: "browser",
    });
    expect(normalized.sessionId).not.toBe(rawId);
    expect(normalized.visitorId).not.toBe(rawId);
    expect(normalized.sessionId).not.toBe(normalized.visitorId);
    vi.mocked(store.enqueue).mockResolvedValueOnce({
      accepted: 0,
      duplicates: 1,
    });
    expect((await post(originA)).json()).toEqual({
      status: "accepted",
      received: 1,
      accepted: 0,
      duplicates: 1,
    });
    expect(vi.mocked(store.enqueue).mock.calls[1][1][0]).toEqual(normalized);
    expect((await post(originB)).statusCode).toBe(202);
    const otherOrigin = vi.mocked(store.enqueue).mock.calls[2][1][0];
    expect(otherOrigin.id).not.toBe(normalized.id);
    expect(otherOrigin.sessionId).not.toBe(normalized.sessionId);
    expect(otherOrigin.visitorId).not.toBe(normalized.visitorId);
    vi.mocked(store.lookupSite).mockResolvedValue({
      ...boundSite,
      workspaceId: "00000000-0000-4000-8000-000000000022",
      projectId: "00000000-0000-4000-8000-000000000023",
      id: "00000000-0000-4000-8000-000000000024",
    });
    expect((await post(originA)).statusCode).toBe(202);
    const otherSite = vi.mocked(store.enqueue).mock.calls[3][1][0];
    expect(otherSite.sessionId).not.toBe(normalized.sessionId);
    expect(otherSite.visitorId).not.toBe(normalized.visitorId);
  });

  it("validates identity pairs and sequencing, and refuses v2 on authenticated server ingestion", async () => {
    const store: CollectorStore = {
      lookupSite: async () => site,
      authenticateServer: async () => site,
      enqueue: vi.fn(async () => ({ accepted: 1, duplicates: 0 })),
      health: async () => true,
    };
    const { app } = await fixture({ store });
    const v2 = { ...event, observationVersion: 2 };
    const post = (events: unknown[], url = "/v1/events") =>
      app.inject({
        method: "POST",
        url,
        headers: { ...headers, authorization: "Bearer " + "x".repeat(43) },
        payload: { ...batch, events },
      });
    expect((await post([v2], "/v1/server-events")).statusCode).toBe(400);
    expect(
      (await post([event, { ...v2, sessionId: event.id }])).statusCode,
    ).toBe(400);
    expect((await post([v2, { ...v2, sessionSequence: 1 }])).statusCode).toBe(
      400,
    );
    expect(
      (
        await post([
          {
            ...v2,
            sessionId: event.id,
            visitorId: event.id,
            sessionSequence: 0,
          },
        ])
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post([
          v2,
          {
            ...v2,
            timestamp: new Date(+now - 7 * 86_400_000 - 1).toISOString(),
          },
        ])
      ).json(),
    ).toEqual({ error: "TIMESTAMP_OUT_OF_RANGE" });
    expect(store.enqueue).not.toHaveBeenCalled();
    expect((await post([v2])).statusCode).toBe(202);
    const [persisted] = vi.mocked(store.enqueue).mock.lastCall![1];
    expect(persisted).toMatchObject({
      observationVersion: 2,
      source: "browser",
    });
    expect(persisted).not.toHaveProperty("visitorId");
    expect(persisted).not.toHaveProperty("sessionId");
  });
});

describe("confirmed business ingestion", () => {
  const serverHeaders = {
    "content-type": "application/json",
    authorization: "Bearer " + "x".repeat(43),
  };
  const payment = {
    ...event,
    type: "event",
    name: "payment_completed",
    conversion: { key: event.id, amountMinor: 1299, currency: "EUR" },
    browserContext: {
      eventId: event.id,
      origin: headers.origin,
      boundAt: now.toISOString(),
    },
  };
  const business = {
    ...batch,
    businessVersion: 2,
    consentPurpose: "business-conversion-v2",
    events: [payment],
  };
  async function securedCollector() {
    const store: CollectorStore = {
      lookupSite: vi.fn(async () => site),
      authenticateServer: vi.fn(async () => site),
      enqueue: vi.fn(async () => ({ accepted: 1, duplicates: 0 })),
      recordRejectedRequest: vi.fn(async () => undefined),
      health: vi.fn(async () => true),
    };
    const { app } = await fixture({ store });
    return {
      store,
      post: (
        payload: unknown,
        url = "/v1/server-events",
        options = serverHeaders,
      ) =>
        app.inject({
          method: "POST",
          url,
          headers: options,
          payload: JSON.stringify(payload),
        }),
    };
  }
  it("acknowledges confirmed facts separately and scopes accepted browser references", async () => {
    const { post, store } = await securedCollector();
    const browser = {
      ...event,
      observationVersion: 2,
      sessionId: event.id,
      visitorId: event.id,
      sessionSequence: 1,
      conversionEligible: true,
    };
    expect(
      (
        await post({ ...batch, events: [browser] }, "/v1/events", {
          ...serverHeaders,
          ...headers,
        })
      ).statusCode,
    ).toBe(202);
    const captured = vi.mocked(store.enqueue).mock.calls[0][1][0];
    expect(captured.conversionEligible).toBe(true);
    const response = await post(business);
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({
      status: "accepted",
      received: 1,
      accepted: 1,
      duplicates: 0,
    });
    const persisted = vi.mocked(store.enqueue).mock.calls[1][1][0];
    expect(persisted).toMatchObject({
      name: "payment_completed",
      businessVersion: 2,
      source: "server",
      url: "https://example.test/",
      conversion: payment.conversion,
      browserContext: {
        eventId: captured.id,
        origin: headers.origin,
        boundAt: now.toISOString(),
      },
    });
    expect(persisted).not.toHaveProperty("visitorId");
    expect(persisted).not.toHaveProperty("sessionId");
    vi.mocked(store.enqueue).mockRejectedValueOnce(
      new AnalyticsBusinessConflict(),
    );
    const conflict = await post(business);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ error: "ANALYTICS_BUSINESS_CONFLICT" });
  });
  it("records scoped rejections only after server authentication and consent", async () => {
    const { post, store } = await securedCollector();
    const expired = { ...event, timestamp: "2026-11-01T00:00:00Z" };
    expect(
      (
        await post({ ...batch, events: [expired] }, "/v1/events", {
          ...serverHeaders,
          ...headers,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post({ ...batch, events: [expired] }, "/v1/server-events", {
          ...serverHeaders,
          authorization: "",
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await post({ ...batch, consent: false, events: [expired] })).statusCode,
    ).toBe(403);
    expect(store.recordRejectedRequest).not.toHaveBeenCalled();
    expect((await post({ ...batch, events: [expired] })).statusCode).toBe(400);
    expect(store.recordRejectedRequest).toHaveBeenCalledExactlyOnceWith(site);
    expect(store.enqueue).not.toHaveBeenCalled();
  });

  it("rejects browser proof, missing purpose, direct attribution and invalid amounts", async () => {
    const { post, store } = await securedCollector();
    expect(
      (await post(business, "/v1/events", { ...serverHeaders, ...headers }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await post(business, "/v1/server-events", {
          ...serverHeaders,
          authorization: "",
        })
      ).statusCode,
    ).toBe(401);
    for (const payload of [
      { ...business, consent: false },
      { ...business, consentPurpose: undefined },
      { ...business, events: [{ ...payment, sessionId: event.id }] },
      { ...business, events: [{ ...payment, campaign: { name: "private" } }] },
      { ...business, events: [{ ...payment, name: "registration_completed" }] },
      { ...business, events: [{ ...payment, conversion: { key: event.id } }] },
      {
        ...business,
        events: [
          { ...payment, conversion: { ...payment.conversion, amountMinor: 0 } },
        ],
      },
      { ...business, events: [{ ...payment, name: "purchase" }] },
    ])
      expect((await post(payload)).statusCode).toBe(400);
    expect(store.enqueue).not.toHaveBeenCalled();
  });
  it("accepts a confirmed amount without untrusted or expired context", async () => {
    const { post, store } = await securedCollector();
    for (const context of [
      { ...payment.browserContext, origin: "https://other.example.test" },
      {
        ...payment.browserContext,
        boundAt: new Date(+now - 86_400_001).toISOString(),
      },
    ]) {
      expect(
        (
          await post({
            ...business,
            events: [{ ...payment, browserContext: context }],
          })
        ).statusCode,
      ).toBe(202);
      expect(vi.mocked(store.enqueue).mock.lastCall?.[1][0]).not.toHaveProperty(
        "browserContext",
      );
    }
  });
});

describe("versioned campaign and location observation", () => {
  const campaign = {
    id: "00000000-0000-4000-8000-000000000042",
    source: "newsletter", medium: "email", name: "registered", term: "safe_term",
    content: "banner", sourcePlatform: "announcement", creativeFormat: "text",
    marketingTactic: "reactivation",
  };
  const landing = "https://example.test/page";
  const alias = "orbit-0123456789abcdef0123";
  const entry = {
    ...event,
    observationVersion: 2,
    attributionVersion: 1,
    attributionEntry: true,
  };
  const configured = {
    ...site,
    campaignCatalog: [{
      ...campaign, channel: "email" as const, landing, legacyAliases: [alias],
    }],
  };
  const fixtureFor = async (options?: Partial<Parameters<typeof buildCollector>[0]>) => {
    const setup = await fixture(options);
    vi.mocked(setup.store.lookupSite).mockResolvedValue(configured);
    return setup;
  };

  it("stamps registered values at the exact landing and never fills in omitted UTMs", async () => {
    const { app, store } = await fixtureFor();
    const response = await app.inject({
      method: "POST", url: "/v1/events", headers,
      payload: { ...batch, events: [{ ...entry, campaignV2: { id: campaign.id, term: campaign.term } }] },
    });
    expect(response.statusCode).toBe(202);
    const accepted = vi.mocked(store.enqueue).mock.calls[0][1][0];
    expect(accepted.campaignV2).toEqual({ id: campaign.id, term: campaign.term, channel: "email" });
    expect(accepted).toMatchObject({ attributionVersion: 1, attributionEntry: true, campaignEvidence: "matched" });
    expect(JSON.stringify(accepted)).not.toMatch(/secret|landing/);
  });

  it("resolves an explicitly registered legacy alias to the canonical campaign", async () => {
    const { app, store } = await fixtureFor();
    const response = await app.inject({
      method: "POST", url: "/v1/events", headers,
      payload: { ...batch, events: [{ ...entry, campaignV2: { alias, source: "newsletter", medium: "email" } }] },
    });
    expect(response.statusCode).toBe(202);
    const accepted = vi.mocked(store.enqueue).mock.calls[0][1][0];
    expect(accepted.campaignV2).toStrictEqual({ id: campaign.id, name: "registered", source: "newsletter", medium: "email", channel: "email" });
    expect(enrichAttribution(configured, accepted).campaignV2).toStrictEqual(accepted.campaignV2);
    expect(accepted.campaignEvidence).toBe("matched");
    expect(JSON.stringify(accepted)).not.toContain(alias);
  });

  it.each([
    [{ ...entry, campaignV2: { ...campaign, id: "00000000-0000-4000-8000-000000000043" } }, "unknown"],
    [{ ...entry, campaignV2: { ...campaign, term: "not_registered" } }, "invalid"],
    [{ ...entry, url: landing + "/other", campaignV2: campaign }, "invalid"],
    [{ ...entry, campaignV2: { alias, source: "incorrect", medium: "email" } }, "invalid"],
    [{ ...entry, campaignMalformed: true }, "invalid"],
  ])("keeps unvalidated campaign data out of durable input", async (event, evidence) => {
    const { app, store } = await fixtureFor();
    const response = await app.inject({
      method: "POST", url: "/v1/events", headers, payload: { ...batch, events: [event] },
    });
    expect(response.statusCode).toBe(202);
    const accepted = vi.mocked(store.enqueue).mock.calls[0][1][0];
    expect(accepted.campaignEvidence).toBe(evidence);
    expect(accepted.campaignV2).toBeUndefined();
  });

  it.each([
    new Set<string>(),
    new Set(["00000000-0000-4000-8000-000000000007"]),
  ])("keeps local geography disabled for sites the operator has not approved", async (geoSiteIds) => {
    const geoLookup = vi.fn(() => ({ country: "DE", source: "local_geoip" as const }));
    const { app, store } = await fixtureFor({ geoLookup, geoSiteIds });
    const response = await app.inject({
      method: "POST", url: "/v1/events", headers,
      payload: { ...batch, events: [{ ...entry, geoConsent: true }] },
    });
    expect(response.statusCode).toBe(202);
    expect(geoLookup).not.toHaveBeenCalled();
    expect(vi.mocked(store.enqueue).mock.calls[0][1][0].geography).toBeUndefined();
  });

  it("uses a closed site allowlist for absent and malformed geography configuration", () => {
    const base = { ANALYTICS_DATABASE_URL: "postgresql://test.invalid/test" };
    expect(collectorConfig(base).ANALYTICS_GEO_SITE_IDS.size).toBe(0);
    expect(collectorConfig({
      ...base, ANALYTICS_GEO_SITE_IDS: site.id + ",malformed",
    }).ANALYTICS_GEO_SITE_IDS.size).toBe(0);
    expect(collectorConfig({
      ...base, ANALYTICS_GEO_SITE_IDS: site.id,
    }).ANALYTICS_GEO_SITE_IDS.has(site.id)).toBe(true);
  });

  it("checks consent and proxy provenance before emitting geography without the grant or IP", async () => {
    const geoLookup = localGeographyLookup({
      version: "fixture-1", generatedAt: now.toISOString(),
      networks: [{ cidr: "8.8.8.0/24", country: "DE", region: "DE-BY" }],
    }, { mode: "proxy", trustedPeers: ["10.0.1.1"] }, now);
    const { app, store } = await fixtureFor({ geoLookup, geoSiteIds: new Set([site.id]) });
    const request = {
      method: "POST" as const, url: "/v1/events",
      headers: { ...headers, "x-orbit-client-ip": "8.8.8.8", "x-forwarded-for": "8.8.8.8" },
    };
    vi.mocked(store.lookupSite).mockResolvedValue({ ...configured, consentRequired: false });
    expect((await app.inject({
      ...request, remoteAddress: "10.0.1.1",
      payload: { ...batch, consent: false, events: [{ ...entry, geoConsent: true }] },
    })).statusCode).toBe(403);
    expect(store.enqueue).not.toHaveBeenCalled();
    for (const [remoteAddress, input] of [
      ["10.0.1.1", entry],
      ["10.0.1.2", { ...entry, geoConsent: true }],
      ["10.0.1.1", { ...entry, geoConsent: true }],
      ["10.0.1.1", { ...entry, geoConsent: true, timestamp: "2026-12-16T11:50:00Z" }],
    ] as const) {
      expect((await app.inject({
        ...request, remoteAddress, payload: { ...batch, events: [input] },
      })).statusCode).toBe(202);
    }
    const accepted = vi.mocked(store.enqueue).mock.calls.map((call) => call[1][0]);
    expect(accepted[0].geography).toBeUndefined();
    expect(accepted[1].geography).toBeUndefined();
    expect(accepted[3].geography).toBeUndefined();
    expect(accepted[2].geography).toEqual({
      country: "DE", region: "DE-BY", source: "local_geoip", databaseVersion: "fixture-1",
    });
    expect(JSON.stringify(accepted)).not.toMatch(/geoConsent|8\.8\.8\.8|10\.0\.1\./);
  });

  it("rejects injection of attribution without a versioned acquisition or forged source labels", async () => {
    const { app, store } = await fixtureFor();
    for (const input of [
      { ...event, campaignV2: campaign },
      { ...entry, campaignV2: { ...campaign, channel: "email" } },
      { ...entry, geography: { country: "DE", source: "local_geoip" } },
    ]) {
      const response = await app.inject({
        method: "POST", url: "/v1/events", headers, payload: { ...batch, events: [input] },
      });
      expect(response.statusCode).toBe(400);
    }
    expect(store.enqueue).not.toHaveBeenCalled();
  });
});
