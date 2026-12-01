import { describe, expect, it } from "vitest";
import { attendedMinutes } from "../src/modules/hr/time-calculation.ts";
describe("HR availability projection", () => {
  it("clips shifts and breaks without adding attendance records", () => {
    const minute = 60000;
    expect(
      attendedMinutes(120 * minute, 240 * minute, [
        {
          startsAt: new Date(60 * minute),
          endsAt: new Date(300 * minute),
          breaks: [
            {
              startsAt: new Date(150 * minute).toISOString(),
              endsAt: new Date(180 * minute).toISOString(),
            },
          ],
        },
      ]),
    ).toBe(90);
  });
  it("does not deduct breaks outside the queried interval", () => {
    expect(
      attendedMinutes(0, 60000, [
        {
          startsAt: new Date(0),
          endsAt: new Date(180000),
          breaks: [
            {
              startsAt: new Date(120000).toISOString(),
              endsAt: new Date(180000).toISOString(),
            },
          ],
        },
      ]),
    ).toBe(1);
  });
});
