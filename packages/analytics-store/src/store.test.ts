import { describe, it, expect } from "vitest";
import { attributionInternalHostsSchema } from "../../module-contracts/src/analytics-attribution.ts";
import { enrichAttribution } from "./attribution-observation.ts";
import { sanitizedEventSchema, type AnalyticsSite } from "./index.ts";
const event = {
  id: "11111111-1111-4111-8111-111111111111",
  occurredAt: "2026-12-16T12:00:00Z",
  type: "pageview",
  url: "https://example.test/",
};
describe("analytics persistence minimization", () => {
  it("refuses arbitrary properties and sensitive URL components", () => {
    for (const extra of [
      { ip: "127.0.0.1" },
      { properties: { email: "test@example.test" } },
      { url: "https://example.test/?token=secret" },
      { url: "https://user:pass@example.test/" },
      { url: "https://example.test/#secret" },
    ])
      expect(
        sanitizedEventSchema.safeParse({ ...event, ...extra }).success,
      ).toBe(false);
  });
  it("accepts minimized records without visitor identity", () =>
    expect(sanitizedEventSchema.parse(event)).toEqual(event));
});

it("validates browser-v2 provenance and requires paired scoped IDs with a sequence", () => {
  const id = "11111111-1111-8111-8111-111111111111";
  const anonymous = { ...event, id, observationVersion: 2, source: "browser" };
  const identified = {
    ...anonymous,
    sessionId: id,
    visitorId: id,
    sessionSequence: 1,
  };
  expect(sanitizedEventSchema.parse(anonymous)).toEqual(anonymous);
  expect(sanitizedEventSchema.parse(identified)).toEqual(identified);
  for (const extra of [
    { source: "server" },
    { sessionId: undefined },
    { visitorId: undefined },
    { visitorId: event.id },
    { id: event.id },
    { sessionSequence: undefined },
    { sessionSequence: -1 },
    { observationVersion: undefined },
  ]) {
    expect(
      sanitizedEventSchema.safeParse({ ...identified, ...extra }).success,
    ).toBe(false);
  }
});

const ap04Event = {
  ...event,
  id: "11111111-1111-8111-8111-111111111111",
  source: "browser",
  observationVersion: 2,
  attributionVersion: 1,
  attributionEntry: true,
};

it("stores only coarse authorized AP04 geography and campaign evidence", () => {
  const geography = {
    country: "DE",
    region: "DE-BY",
    source: "local_geoip",
    databaseVersion: "2026-12-01",
  };
  expect(
    sanitizedEventSchema.safeParse({ ...ap04Event, geography }).success,
  ).toBe(true);
  for (const extra of [
    { attributionEntry: undefined, geography },
    { attributionVersion: undefined, geography },
    { geography: { ...geography, source: "server" } },
    { geography: { ...geography, ip: "192.0.2.1" } },
    { geography: { ...geography, region: "AU-QLD" } },
    { attributionAcquisition: { channel: "email" } },
    { url: "https://invalid host.test/" },
    { campaignV2: { id: event.id, channel: "email" } },
  ])
    expect(
      sanitizedEventSchema.safeParse({ ...ap04Event, ...extra }).success,
    ).toBe(false);
});

it("uses canonical hostname boundaries for internal, search and social referrers", () => {
  const approved = ["[2001:db8::1]", "xn--bcher-kva.example"];
  expect(attributionInternalHostsSchema.parse(approved)).toEqual(approved);
  for (const invalid of [
    "[2001:0db8::1]",
    "[2001:db8::1]:443",
    "bücher.example",
    "host.test.",
    "host.test:443",
    "Host.test",
    "host.test/return",
  ])
    expect(
      attributionInternalHostsSchema.safeParse([invalid]).success,
      invalid,
    ).toBe(false);
  const site: AnalyticsSite = {
    id: event.id,
    workspaceId: event.id,
    projectId: event.id,
    trackingId: event.id,
    allowedOrigins: ["https://example.test", "https://www.example.test"],
    attributionInternalHosts: approved,
    consentRequired: true,
    enabled: true,
    retentionDays: 30,
    configVersion: 1,
    validUntil: new Date(event.occurredAt),
  };
  function classify(referrer?: string) {
    const classified = enrichAttribution(
      site,
      sanitizedEventSchema.parse({ ...ap04Event, referrer }),
    );
    return "attributionAcquisition" in classified
      ? classified.attributionAcquisition
      : undefined;
  }
  expect(classify("https://[2001:db8::1]:8443/return")).toBeUndefined();
  expect(classify("https://bücher.example/return")).toBeUndefined();
  expect(classify("https://www.example.test./return")).toBeUndefined();
  expect(classify("https://sub.example.test/")).toEqual({
    channel: "referral",
  });
  expect(classify("https://google.com.referrer.invalid/")).toEqual({
    channel: "referral",
  });
  expect(classify("https://www.google.com./")).toEqual({
    channel: "organic_search",
    platform: "google",
  });
  expect(classify("https://www.linkedin.com/feed/")).toEqual({
    channel: "social",
    platform: "linkedin",
  });
  expect(classify()).toEqual({ channel: "direct" });
});
