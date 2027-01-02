import { describe, expect, it } from "vitest";
import { permitsOrderIntake } from "../src/modules/commerce/order-intake-target.ts";

describe("commerce order intake target", () => {
  const project = "e9c2a780-c3d8-4b2a-aa15-b38fdce79d07";
  const channel = "8f372f54-d2ec-4c8f-a01a-1e6e2d22214d";
  const other = "e452e462-f541-4855-ac13-cce2dc42c126";
  const target = project + "/" + channel;

  it("only accepts the configured project and channel together", () => {
    expect(permitsOrderIntake(project, channel, target)).toBe(true);
    expect(permitsOrderIntake(project, other, target)).toBe(false);
    expect(permitsOrderIntake(other, channel, target)).toBe(false);
    expect(permitsOrderIntake(project, channel, project)).toBe(false);
  });

  it("retains normal per-channel authorization for unpinned installations", () => {
    expect(permitsOrderIntake(project, channel, "")).toBe(true);
  });
});
