import { describe, expect, it } from "vitest";
import {
  nextRecurringOrderSlot,
  recurringOrderDate,
  recurringOrderPeriod,
  recurringOrderSlot,
} from "./recurring-order-calendar.ts";

const window = { startsOn: "2027-01-01", endsOn: "2028-04-30" };

describe("AP08.43 Berlin month-end calendar", () => {
  it.each([
    ["2027-02", "2027-02-28T08:00:00.000Z"],
    ["2027-03", "2027-03-31T07:00:00.000Z"],
    ["2027-10", "2027-10-31T08:00:00.000Z"],
    ["2028-02", "2028-02-29T08:00:00.000Z"],
  ])("converts %s at 09:00 to the correct instant", (period, iso) => {
    expect(recurringOrderSlot(period, window)?.at.toISOString()).toBe(iso);
  });

  it("uses the Berlin period instead of the UTC date", () => {
    const instant = new Date("2027-03-31T22:00:00.000Z");
    expect(recurringOrderDate(instant)).toBe("2027-04-01");
    expect(recurringOrderPeriod(instant)).toBe("2027-04");
  });

  it("honors inclusive template limits without waking again for an already due slot", () => {
    const bounds = { startsOn: "2027-02-28", endsOn: "2027-03-30" };
    expect(
      nextRecurringOrderSlot(new Date("2027-01-01T00:00Z"), bounds)?.period,
    ).toBe("2027-02");
    expect(
      nextRecurringOrderSlot(new Date("2027-02-28T08:00Z"), bounds),
    ).toBeNull();
    expect(recurringOrderSlot("2027-03", bounds)).toBeNull();
  });
});
