import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatShippingTrackingUrl,
  validShippingTrackingTemplate,
} from "../src/modules/logistics/shipping-tracking-url.ts";

describe("approved shipping tracking URLs", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("encodes one unique tracking value and rechecks the approved host on each read", () => {
    const template = "https://track.example.com/parcel?code={trackingNumber}";
    vi.stubEnv("ORBIT_LOGISTICS_TRACKING_HOSTS", "track.example.com");
    expect(validShippingTrackingTemplate(template)).toBe(true);
    expect(formatShippingTrackingUrl(template, "AB?/#")).toBe(
      "https://track.example.com/parcel?code=AB%3F%2F%23",
    );
    vi.stubEnv("ORBIT_LOGISTICS_TRACKING_HOSTS", "");
    expect(formatShippingTrackingUrl(template, "AB")).toBeNull();
  });

  it("rejects ambiguity, unsupported origins and a placeholder outside a path or query value", () => {
    vi.stubEnv("ORBIT_LOGISTICS_TRACKING_HOSTS", "track.example.com");
    for (const template of [
      "http://track.example.com/{trackingNumber}",
      "https://not.track.example.com/{trackingNumber}",
      "https://track.example.com.evil.test/{trackingNumber}",
      "https://track.example.com:8443/{trackingNumber}",
      "https://track.example.com@evil.test/{trackingNumber}",
      "https://track.example.com/{trackingNumber}#",
      "https://track.example.com/?{trackingNumber}=value",
      "https://{trackingNumber}.track.example.com/",
      "https://track.example.com/{trackingNumber}/{trackingNumber}",
    ])
      expect(validShippingTrackingTemplate(template), template).toBe(false);
    expect(
      formatShippingTrackingUrl(
        "https://track.example.com/{trackingNumber}/item",
        "..",
      ),
    ).toBeNull();
  });
});
