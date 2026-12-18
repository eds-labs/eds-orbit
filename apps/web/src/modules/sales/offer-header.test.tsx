import { describe, expect, it } from "vitest";
import { mayOpenOfferDraft, mayRevise, offerHeaderPlan } from "./offer-header";

const today = "2026-12-16";
const draft = {
  id: "current",
  orderId: null,
  status: "draft" as const,
  validThrough: today,
  revisions: [
    {
      id: "current",
      status: "draft" as const,
      revision: 1,
      createdAt: "2026-12-09T12:15:00Z",
    },
  ],
};

describe("AP08-UX.03 offer header", () => {
  it.each([
    ["draft", "release"],
    ["released", "accept"],
    ["accepted", "order"],
    ["expired", "edit"],
    ["rejected", "edit"],
  ] as const)(
    "prioritizes the authorized action for a current %s revision",
    (status, primary) => {
      const offer = { ...draft, status };
      expect(offerHeaderPlan(offer, true, today).primary).toBe(primary);
      expect(offerHeaderPlan(offer, false, today)).toEqual({
        primary: null,
        blocker: "readOnly",
      });
      expect(mayRevise(offer)).toBe(status !== "accepted");
    },
  );

  it("does not offer release on a draft past its UTC validity or invalidate an accepted sale", () => {
    const expiredDraft = { ...draft, validThrough: "2026-12-15" };
    expect(offerHeaderPlan(expiredDraft, true, today)).toEqual({
      primary: "edit",
      blocker: "expired",
    });
    expect(
      offerHeaderPlan({ ...expiredDraft, status: "accepted" }, true, today),
    ).toEqual({ primary: "order" });
  });

  it("only opens a linked order, including for a read-only viewer", () => {
    for (const write of [true, false]) {
      expect(
        offerHeaderPlan(
          { ...draft, status: "accepted", orderId: "booked" },
          write,
          today,
        ),
      ).toEqual({ primary: "linked" });
    }
  });

  it("protects older revisions and never infers an actionable latest revision", () => {
    const historical = { ...draft, id: "old", status: "rejected" as const };
    expect(mayRevise(historical)).toBe(false);
    expect(offerHeaderPlan(historical, true, today)).toEqual({
      primary: "latest",
      blocker: "superseded",
    });
    expect(
      offerHeaderPlan({ ...historical, revisions: [] }, true, today),
    ).toEqual({ primary: null, blocker: "unverified" });
  });
});

describe("AP08-UX.15 direct offer editing", () => {
  it("opens only the current writable draft from the list", () => {
    expect(mayOpenOfferDraft(draft, true)).toBe(true);
    expect(mayOpenOfferDraft(draft, false)).toBe(false);
    expect(mayOpenOfferDraft({ ...draft, id: "older" }, true)).toBe(false);
    expect(mayOpenOfferDraft({ ...draft, revisions: [] }, true)).toBe(false);
    expect(mayOpenOfferDraft({ ...draft, orderId: "order" }, true)).toBe(false);
    for (const status of ["released", "accepted", "rejected", "expired", "superseded"] as const)
      expect(mayOpenOfferDraft({ ...draft, status }, true)).toBe(false);
  });
});
