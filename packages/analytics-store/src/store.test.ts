import { describe, it, expect } from "vitest";
import { sanitizedEventSchema } from "./index.ts";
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
