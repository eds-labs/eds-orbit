import { describe, expect, it } from "vitest";
import { isCurrentJobClaim } from "./job-claim.ts";

const now = Date.parse("2026-12-14T09:00:00.000Z");
const claim = {
  status: "running",
  attempts: 1,
  worker: "worker-a",
  leaseUntil: "2026-12-14T09:02:00.000Z",
};

describe("claim-fenced job finalization", () => {
  it("allows completion or failure recording for the same unexpired claim", () => {
    expect(isCurrentJobClaim({ ...claim }, claim, now)).toBe(true);
  });

  it.each([
    { status: "retry_scheduled" },
    { attempts: 2 },
    { worker: "worker-b" },
    { leaseUntil: "2026-12-14T09:04:00.000Z" },
    {
      attempts: 2,
      worker: "worker-b",
      leaseUntil: "2026-12-14T09:04:00.000Z",
    },
  ])(
    "rejects completion or failure recording after claim changes %j",
    (change) => {
      expect(isCurrentJobClaim({ ...claim, ...change }, claim, now)).toBe(
        false,
      );
    },
  );

  it("rejects an expired claim even before recovery starts", () => {
    expect(isCurrentJobClaim(claim, claim, Date.parse(claim.leaseUntil))).toBe(
      false,
    );
  });
});
