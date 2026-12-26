import { afterEach, describe, expect, it, vi } from "vitest";
import { campaignUtmFields, classifyDevice, createAnalytics, readCampaignTags, sanitizedUrl, type AnalyticsEvent } from "./index";
import {
  campaignAliasSchema,
  campaignTagsSchema,
  campaignUtmFields as serverUtmFields,
} from "../../module-contracts/src/analytics-campaigns.ts";

function fixture() {
  const target = new EventTarget();
  const document = new EventTarget();
  Object.assign(document, {
    referrer: "https://ref.test/path?email=private#token",
  });
  const location = new URL(
    "https://site.test/start?email=private&utm_source=newsletter&utm_campaign=private#token",
  );
  const history = {
    pushState(_data: unknown, _unused: string, url?: string | URL | null) {
      if (url) location.href = new URL(url, location).href;
    },
    replaceState(_data: unknown, _unused: string, url?: string | URL | null) {
      if (url) location.href = new URL(url, location).href;
    },
  };
  const fetch = vi.fn().mockResolvedValue({ status: 202 });
  const browser = Object.assign(target, {
    document,
    location,
    history,
    crypto: globalThis.crypto,
    fetch,
  }) as unknown as Window;
  return { browser, fetch, location, history, document };
}
const options = {
  endpoint: "https://collector.test",
  trackingId: "oa_test_public_123456",
};
const clients: ReturnType<typeof createAnalytics>[] = [];
function make(config = {}, state = fixture()) {
  const client = createAnalytics({ ...options, ...config }, state.browser);
  clients.push(client);
  return { ...state, client };
}
function payload(fetch: ReturnType<typeof vi.fn>, index = 0) {
  return JSON.parse(fetch.mock.calls[index][1].body);
}
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  vi.useRealTimers();
});

describe("native browser analytics", () => {
  it("captures nothing before consent, sanitizes URLs, and defaults to cookieless", async () => {
    const { client, fetch } = make();
    client.event("before");
    await client.flush();
    expect(fetch).not.toHaveBeenCalled();
    client.grantConsent();
    client.event("signup");
    await client.flush();
    const body = payload(fetch);
    expect(body.consent).toBe(true);
    expect(body.events).toHaveLength(2);
    expect(body.events[0]).toMatchObject({
      type: "pageview",
      url: "https://site.test/start",
      referrer: "https://ref.test/path",
    });
    expect(body.events[0].sessionId).toBeUndefined();
    expect(body.events[0].campaign).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("private");
    expect(fetch.mock.calls[0][1]).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  });
  it("tracks initial and SPA path transitions while ignoring query/hash-only changes", async () => {
    const { client, fetch, browser, history } = make();
    client.grantConsent();
    history.pushState(null, "", "/next?q=secret");
    history.replaceState(null, "", "/next#secret");
    browser.dispatchEvent(new Event("popstate"));
    await client.flush();
    expect(
      payload(fetch).events.map((event: { url: string }) => event.url),
    ).toEqual(["https://site.test/start", "https://site.test/next"]);
  });
  it("retries stable IDs with a finite retry budget", async () => {
    vi.useFakeTimers();
    const { client, fetch } = make();
    fetch.mockResolvedValue({ status: 503 });
    client.grantConsent();
    await client.flush();
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(payload(fetch, 3).events).toEqual(payload(fetch).events);
  });
  it("does not retry permanent validation rejection", async () => {
    vi.useFakeTimers();
    const { client, fetch } = make();
    fetch.mockResolvedValue({ status: 400 });
    client.grantConsent();
    await client.flush();
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("bounds queued traffic to 100 and batches to 20", async () => {
    vi.useFakeTimers();
    const { client, fetch } = make();
    client.grantConsent();
    for (let i = 0; i < 200; i++) client.event("action");
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(
      fetch.mock.calls.every(
        (_, index) => payload(fetch, index).events.length === 20,
      ),
    ).toBe(true);
  });
  it("splits long valid URLs below the collector byte limit", async () => {
    vi.useFakeTimers();
    const state = fixture();
    state.location.href = `https://site.test/${"x".repeat(2000)}`;
    Object.assign(state.document, {
      referrer: `https://ref.test/${"y".repeat(2000)}`,
    });
    const { client, fetch } = make({}, state);
    client.grantConsent();
    for (let i = 0; i < 19; i++) client.event("action");
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      fetch.mock.calls.every(
        (call) => new TextEncoder().encode(call[1].body).byteLength <= 60_000,
      ),
    ).toBe(true);
    expect(
      fetch.mock.calls.flatMap((_, index) => payload(fetch, index).events),
    ).toHaveLength(20);
  });
  it("revokes buffered and in-flight work, allowing fresh explicit consent", async () => {
    const { client, fetch } = make({ sessions: true });
    let reject!: (error: Error) => void;
    fetch.mockImplementationOnce(
      () =>
        new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    );
    client.grantConsent();
    const pending = client.flush();
    const first = payload(fetch).events[0];
    client.revokeConsent();
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    reject(new Error("aborted"));
    await pending;
    client.event("blocked");
    await client.flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    client.grantConsent();
    await client.flush();
    expect(payload(fetch, 1).events).toHaveLength(1);
    expect(payload(fetch, 1).events[0].sessionId).not.toBe(first.sessionId);
  });
  it("requires opt-in and consent for memory sessions; explicit revocation always stops capture", async () => {
    const { client, fetch } = make({ consentRequired: false, sessions: true });
    await client.flush();
    expect(payload(fetch).consent).toBe(false);
    expect(payload(fetch).events[0].sessionId).toBeUndefined();
    client.revokeConsent();
    client.event("blocked");
    await client.flush();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("excludes internal traffic and restores hooks on destroy", async () => {
    const fixtureState = fixture();
    const original = fixtureState.history.pushState;
    const { client, fetch, history } = make({ excluded: true }, fixtureState);
    client.grantConsent();
    client.event("action");
    await client.flush();
    expect(fetch).not.toHaveBeenCalled();
    client.destroy();
    expect(history.pushState).toBe(original);
  });
  it("allows only explicitly approved bounded campaign codes", async () => {
    const { client, fetch } = make({
      campaignAllowlist: { source: ["newsletter"] },
    });
    client.grantConsent();
    await client.flush();
    expect(payload(fetch).events[0].campaign).toEqual({ source: "newsletter" });
  });
  it("records outbound host only, retaining the source page URL", async () => {
    const { client, fetch, document } = make();
    client.grantConsent();
    const click = new Event("click");
    Object.defineProperty(click, "target", {
      value: {
        closest: () => ({
          getAttribute: () => "https://store.test/path?email=private#token",
        }),
      },
    });
    document.dispatchEvent(click);
    await client.flush();
    expect(payload(fetch).events[1]).toMatchObject({
      type: "outbound",
      name: "store.test",
      url: "https://site.test/start",
    });
  });
  it("supports explicit hash routes and exact safe path/event allowlists", async () => {
    const { client, fetch, browser, location } = make({
      hashRouting: true,
      pathAllowlist: ["/start/settings"],
      eventAllowlist: ["saved"],
    });
    client.grantConsent();
    await client.flush();
    expect(fetch).not.toHaveBeenCalled();
    location.hash = "/settings?private=token";
    browser.dispatchEvent(new Event("hashchange"));
    client.event("private_name");
    client.event("saved");
    await client.flush();
    expect(payload(fetch).events).toHaveLength(2);
    expect(payload(fetch).events[0].url).toBe(
      "https://site.test/start/settings",
    );
    expect(JSON.stringify(payload(fetch))).not.toContain("private");
  });
  it("allows explicit memory-only visitor identity after consent and clears it on revoke", async () => {
    const { client, fetch } = make({ visitors: true, consentRequired: false });
    await client.flush();
    expect(payload(fetch).events[0].visitorId).toBeUndefined();
    client.grantConsent();
    client.event("action");
    await client.flush();
    const id = payload(fetch, 1).events[0].visitorId;
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    client.event("next");
    await client.flush();
    expect(payload(fetch, 2).events[0].visitorId).toBe(id);
    client.revokeConsent();
    client.grantConsent();
    await client.flush();
    expect(payload(fetch, 3).events[0].visitorId).not.toBe(id);
  });
  it("emits only coarse device classifications with an honest unknown fallback", () => {
    expect(classifyDevice()).toEqual({
      kind: "unknown",
      browser: "other",
      os: "other",
    });
    expect(
      classifyDevice("Mozilla Android 10 Mobile Chrome/120.0 Safari/537.36"),
    ).toEqual({ kind: "mobile", browser: "chrome", os: "android" });
    expect(classifyDevice("Mozilla iPad Safari/605.1")).toEqual({
      kind: "tablet",
      browser: "safari",
      os: "ios",
    });
    expect(classifyDevice("Mozilla Windows Chrome/120.0 Edg/120.0")).toEqual({
      kind: "desktop",
      browser: "edge",
      os: "windows",
    });
  });
  it("skips capture where secure random UUID support is unavailable", async () => {
    const state = fixture();
    Object.defineProperty(state.browser, "crypto", { value: {} });
    const { client, fetch } = make({}, state);
    expect(() => client.grantConsent()).not.toThrow();
    client.event("action");
    await client.flush();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("strips credentials and rejects unsafe protocols or excessive URLs", () => {
    expect(
      sanitizedUrl("https://user:pass@site.test/page?token=x#secret"),
    ).toBe("https://site.test/page");
    expect(sanitizedUrl("javascript:alert(1)")).toBeUndefined();
    expect(
      sanitizedUrl(`https://site.test/${"x".repeat(2048)}`),
    ).toBeUndefined();
  });
});

it("provides named standard browser events without backend revenue metadata", async () => {
  const { client, fetch } = make();
  client.grantConsent();
  client.standardEvent("registration");
  client.standardEvent("download");
  await client.flush();
  expect(
    payload(fetch)
      .events.map((e: { name?: string }) => e.name)
      .filter(Boolean),
  ).toEqual(["registration", "download"]);
  expect(() => client.standardEvent("purchase" as never)).toThrow(
    "BACKEND_OR_UNKNOWN_STANDARD_EVENT",
  );
});


it("supports explicit publisher capture with origin-only referrers", async () => {
  const state = fixture();
  const push = state.history.pushState;
  const {client,fetch} = make({automaticPageviews:false,automaticOutbound:false,referrerPolicy:"origin"},state);
  client.grantConsent();
  state.history.pushState(null,"","/next");
  state.browser.dispatchEvent(new Event("popstate"));
  await client.flush();
  expect(fetch).not.toHaveBeenCalled();
  expect(state.history.pushState).toBe(push);
  client.pageview();
  client.event("approved_click");
  await client.flush();
  expect(payload(fetch).events).toHaveLength(2);
  expect(payload(fetch).events[0]).toMatchObject({url:"https://site.test/next",referrer:"https://ref.test/"});
  expect(JSON.stringify(payload(fetch))).not.toContain("/path");
  client.revokeConsent();
  client.pageview();
  await client.flush();
  expect(fetch).toHaveBeenCalledTimes(1);
});


it("rechecks a live publisher policy before retry transport",async()=>{
 vi.useFakeTimers();let allowed=true;const state=fixture();state.fetch.mockResolvedValue({status:503});
 const {client,fetch}=make({captureAllowed:()=>allowed},state);client.grantConsent();await client.flush();expect(fetch).toHaveBeenCalledTimes(1);
 allowed=false;await vi.advanceTimersByTimeAsync(5000);await client.flush();expect(fetch).toHaveBeenCalledTimes(1);
});

describe("versioned browser observations", () => {
  it("uses the publisher pathname allowlist, including returning from excluded routes", async () => {
    const { client, fetch, history } = make({
      observationVersion: 2,
      normalizePathname: (path: string) => path === "/" ? path : path.replace(/\/$/, "") + "/",
      pathAllowlist: ["/start/", "/next/"],
      campaignAllowlist: { source: ["newsletter"] },
    });
    client.grantConsent();
    history.pushState(null, "", "/private");
    history.pushState(null, "", "/start/?utm_source=newsletter");
    history.replaceState(null, "", "/start?secret=ignored");
    history.pushState(null, "", "/next");
    await client.flush();
    const events = payload(fetch).events;
    expect(events.map((event: AnalyticsEvent) => event.url)).toEqual([
      "https://site.test/start/",
      "https://site.test/start/",
      "https://site.test/next/",
    ]);
    expect(events[0]).toMatchObject({
      observationVersion: 2,
      referrer: "https://ref.test/path",
      campaign: { source: "newsletter" },
    });
    expect(events[1].referrer).toBeUndefined();
    expect(events[1].campaign).toBeUndefined();
    expect(events[2].referrer).toBeUndefined();
    expect(events.every((event: AnalyticsEvent) => !event.sessionId && !event.visitorId)).toBe(true);
    expect(fetch.mock.calls[0][1].keepalive).toBe(true);
  });

  it("records the current route when a full queue finally has space", async () => {
    vi.useFakeTimers();
    const { client, fetch, history } = make({
      observationVersion: 2,
      automaticPageviews: false,
    });
    client.grantConsent();
    for (let i = 0; i < 100; i++) client.event("action");
    history.pushState(null, "", "/next");
    client.pageview();
    await vi.runAllTimersAsync();
    const events = fetch.mock.calls.flatMap((_, index) => payload(fetch, index).events);
    expect(events).toHaveLength(101);
    expect(events.filter((event: AnalyticsEvent) => event.type === "pageview")).toMatchObject([
      { url: "https://site.test/next" },
    ]);
  });

  it("isolates rejected events within a batch while keeping IDs and never retrying origin failures", async () => {
    const { client, fetch } = make({ observationVersion: 2, automaticPageviews: false });
    fetch.mockImplementation(async (_url, init) => {
      const events: AnalyticsEvent[] = JSON.parse(init.body).events;
      if (events.some((event) => event.name === "invalid")) {
        return Response.json({ error: "TIMESTAMP_OUT_OF_RANGE" }, { status: 400 });
      }
      return Response.json({}, { status: events[0].name === "blocked" ? 403 : 202 });
    });
    client.grantConsent();
    client.event("first");
    client.event("invalid");
    client.event("blocked");
    client.event("last");
    await client.flush();

    const eventsByRequest = fetch.mock.calls.map((_, index) => payload(fetch, index).events);
    expect(eventsByRequest.map((events: AnalyticsEvent[]) => events.map((event) => event.name))).toEqual([
      ["first", "invalid", "blocked", "last"],
      ["first", "invalid"],
      ["first"],
      ["invalid"],
      ["blocked", "last"],
    ]);
    for (const events of eventsByRequest) {
      for (const event of events) expect(eventsByRequest[0]).toContainEqual(event);
    }
  });

  it("honors Retry-After even when the publisher calls flush again", async () => {
    vi.useFakeTimers();
    const { client, fetch } = make({ observationVersion: 2 });
    fetch.mockResolvedValueOnce(Response.json({}, { status: 429, headers: { "Retry-After": "5" } }));
    client.grantConsent();
    await client.flush();
    await client.flush();
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(payload(fetch, 1).events).toEqual(payload(fetch).events);
  });

  it("emits no identifiers when separately authorized storage is unavailable", async () => {
    let identity = "publisher-choice-generation";
    const { client, fetch } = make({ observationVersion: 2, identityConsent: () => identity });
    client.grantConsent();
    await client.flush();
    expect(payload(fetch).events[0]).toMatchObject({ observationVersion: 2 });
    expect(JSON.stringify(payload(fetch))).not.toContain(identity);
    expect(payload(fetch).events[0].visitorId).toBeUndefined();
    expect(payload(fetch).events[0].sessionId).toBeUndefined();
    expect(payload(fetch).events[0].sessionSequence).toBeUndefined();

    client.event("discard_on_identity_change");
    identity = "a-later-decision";
    client.resetIdentity();
    await client.flush();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it("pauses the rest of a split v2 batch on a transient response without consuming attempts", async () => {
  vi.useFakeTimers();
  const { client, fetch } = make({ observationVersion: 2, automaticPageviews: false });
  fetch
    .mockResolvedValueOnce(Response.json({ error: "INVALID_BATCH" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { "Retry-After": "5" } }))
    .mockImplementation(async () => Response.json({}, { status: 503 }));
  client.grantConsent();
  for (const name of ["first", "second", "third", "fourth"]) client.event(name);
  await client.flush();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(payload(fetch, 1).events).toEqual(payload(fetch).events.slice(0, 2));
  await vi.advanceTimersByTimeAsync(4999);
  await client.flush();
  expect(fetch).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(payload(fetch, 2).events).toEqual(payload(fetch).events);
  await vi.runAllTimersAsync();
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(payload(fetch, 5).events).toEqual(payload(fetch).events.slice(2));
});

it("preserves an already sent pageview across identity-only consent changes", async () => {
  let preference: string | null = null;
  const { client, fetch, history } = make({
    observationVersion: 2,
    identityConsent: () => preference,
  });
  client.grantConsent();
  await client.flush();
  preference = "new-grant";
  client.resetIdentity();
  client.pageview();
  await client.flush();
  expect(fetch).toHaveBeenCalledTimes(1);

  history.pushState(null, "", "/next");
  preference = null;
  client.resetIdentity();
  client.pageview();
  await client.flush();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(payload(fetch, 1).events).toMatchObject([{ url: "https://site.test/next" }]);
});

const campaignId = "00000000-0000-4000-8000-000000000042";
const allTags = {
  id: campaignId, source: "google", medium: "cpc", name: "spring",
  term: "group_1", content: "clip-2", sourcePlatform: "ads",
  creativeFormat: "video", marketingTactic: "prospecting",
};
const tagQuery = new URLSearchParams(Object.entries(allTags).map(([field, value]) => [
  campaignUtmFields[field as keyof typeof campaignUtmFields], value,
])).toString();

function acquisitionFixture(type: "navigate" | "reload" | "back_forward" = "navigate") {
  const state = fixture();
  state.location.search = tagQuery + "&email=never-track%40example.test";
  const navigation = { name: state.location.href, type };
  Object.assign(state.browser, { performance: { getEntriesByType: () => [navigation] } });
  return state;
}

describe("versioned acquisition tracking", () => {
  it("uses the same nine safe public fields as the authority", () => {
    expect(campaignUtmFields).toEqual(serverUtmFields);
    const decoded = readCampaignTags(new URLSearchParams(tagQuery + "&utm_term_other=private"));
    expect(decoded).toEqual(allTags);
    expect(campaignTagsSchema.parse(decoded)).toEqual(allTags);
    const alias = "orbit-0123456789abcdef0123";
    const fromAlias = readCampaignTags(new URLSearchParams({
      utm_campaign: alias, utm_source: "google", utm_medium: "cpc",
    }));
    expect(campaignAliasSchema.parse(fromAlias)).toEqual({ alias, source: "google", medium: "cpc" });
  });

  it.each([
    "&utm_id=" + campaignId,
    "&UTM_SOURCE=google",
    "&utm_source=another",
    "&utm_content=other%40example.test",
    "&utm_marketing_tactic=",
  ])("turns ambiguous or private campaign data into a label-free marker (%s)", async (query) => {
    const state = acquisitionFixture();
    state.location.search = tagQuery + query;
    Object.assign(state.browser, { performance: { getEntriesByType: () => [{ name: state.location.href, type: "navigate" }] } });
    const { client, fetch } = make({ campaignTracking: true, observationVersion: 2 }, state);
    client.grantConsent();
    await client.flush();
    const [entry] = payload(fetch).events;
    expect(entry).toMatchObject({ attributionVersion: 1, attributionEntry: true, campaignMalformed: true });
    expect(entry.campaignV2).toBeUndefined();
    expect(JSON.stringify(entry)).not.toContain("example.test");
  });

  it("captures campaign once on a consented document entry and strips revoked location before upload", async () => {
    const state = acquisitionFixture();
    let geo = true;
    const { client, fetch, history } = make({
      campaignTracking: true, observationVersion: 2, geoConsent: () => geo,
    }, state);
    await client.flush();
    expect(fetch).not.toHaveBeenCalled();
    client.grantConsent();
    history.pushState(null, "", "/next?" + tagQuery);
    geo = false;
    client.revokeGeography();
    geo = true;
    await client.flush();
    const [entry, next] = payload(fetch).events;
    expect(entry).toMatchObject({ attributionVersion: 1, attributionEntry: true, campaignV2: allTags });
    expect(entry.geoConsent).toBeUndefined();
    expect(next.attributionVersion).toBe(1);
    expect(next.attributionEntry).toBeUndefined();
    expect(next.campaignV2).toBeUndefined();
    expect(next.geoConsent).toBeUndefined();
    expect(JSON.stringify(payload(fetch))).not.toContain("never-track");
  });

  it.each(["reload", "back_forward"] as const)("does not observe %s as a new acquisition", async (type) => {
    const { client, fetch } = make({
      campaignTracking: true, observationVersion: 2, geoConsent: () => true,
    }, acquisitionFixture(type));
    client.grantConsent();
    await client.flush();
    const [entry] = payload(fetch).events;
    expect(entry.attributionVersion).toBe(1);
    expect(entry.attributionEntry).toBeUndefined();
    expect(entry.campaignV2).toBeUndefined();
    expect(entry.geoConsent).toBeUndefined();
  });

  it("does not treat a query inserted before consent as document acquisition", async () => {
    const { client, fetch, history } = make({
      campaignTracking: true, observationVersion: 2,
    }, acquisitionFixture());
    history.pushState(null, "", "/start?" + tagQuery + "&utm_other=inserted");
    client.grantConsent();
    await client.flush();
    expect(payload(fetch).events[0]).toMatchObject({ attributionVersion: 1 });
    expect(payload(fetch).events[0].attributionEntry).toBeUndefined();
  });

  it("aborts in-flight geography while preserving a permitted retry", async () => {
    vi.useFakeTimers();
    const { client, fetch } = make({
      campaignTracking: true, observationVersion: 2, geoConsent: () => true,
    }, acquisitionFixture());
    let signal: AbortSignal | undefined;
    fetch.mockImplementationOnce((_url, options: RequestInit) => {
      signal = options.signal ?? undefined;
      return new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }),
      );
    });
    client.grantConsent();
    const pending = client.flush();
    expect(payload(fetch).events[0]).toHaveProperty("geoConsent", true);
    client.revokeGeography();
    expect(signal?.aborted).toBe(true);
    await pending;
    await vi.runAllTimersAsync();
    expect(payload(fetch, 1).events[0]).toMatchObject({ attributionEntry: true });
    expect(payload(fetch, 1).events[0].geoConsent).toBeUndefined();
  });

  it("keeps the explicit geographic grant out of retries after withdrawal", async () => {
    vi.useFakeTimers();
    const { client, fetch } = make({
      campaignTracking: true, observationVersion: 2, geoConsent: () => true,
    }, acquisitionFixture());
    fetch.mockResolvedValueOnce({ status: 503 });
    client.grantConsent();
    await client.flush();
    expect(payload(fetch).events[0]).toHaveProperty("geoConsent", true);
    client.revokeGeography();
    await vi.runAllTimersAsync();
    expect(payload(fetch, 1).events[0].geoConsent).toBeUndefined();
    expect(payload(fetch, 1).events[0].id).toBe(payload(fetch).events[0].id);
  });
});
